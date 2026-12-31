import db from '../config/db.js';
import { createUniqueSlug } from '../utils/slug.js';
import { logActivity } from '../services/activityService.js';

const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

const validId = (value) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

async function findTag(id) {
  const [rows] = await db.query(
    `SELECT
      t.id,
      t.name,
      t.slug,

      (SELECT COUNT(*)
       FROM article_tags at
       WHERE at.tag_id = t.id) AS article_count

    FROM tags t
    WHERE t.id = ?
    LIMIT 1`,
    [id]
  );

  return rows[0] || null;
}

// ============================================
// GET TAGS
// ============================================

// ============================================
// GET TAGS
// Supports:
// /admin/tags?page=1&limit=50
// /admin/tags?search=kerala&page=1&limit=50
// /admin/tags?all=1
// ============================================

export const getTags = asyncHandler(async (req, res) => {
  const fetchAll =
    req.query.all === "1" ||
    req.query.all === "true";

  const page = Math.max(
    1,
    Number.parseInt(req.query.page, 10) || 1
  );

  const limit = Math.min(
    100,
    Math.max(
      1,
      Number.parseInt(req.query.limit, 10) || 50
    )
  );

  const search = String(req.query.search || "").trim();

  const conditions = [];
  const params = [];

  if (search) {
    conditions.push(
      "(t.name LIKE ? OR t.slug LIKE ?)"
    );

    const term = `%${search}%`;
    params.push(term, term);
  }

  const where = conditions.length
    ? `WHERE ${conditions.join(" AND ")}`
    : "";

  const [countRows] = await db.query(
    `SELECT COUNT(*) AS total
     FROM tags t
     ${where}`,
    params
  );

  const total = Number(countRows[0]?.total || 0);
  const offset = (page - 1) * limit;

  const selectQuery = `
    SELECT
      t.id,
      t.name,
      t.slug,

      (
        SELECT COUNT(*)
        FROM article_tags at
        WHERE at.tag_id = t.id
      ) AS article_count

    FROM tags t

    ${where}

    ORDER BY t.name ASC, t.id DESC
  `;

  const [rows] = fetchAll
    ? await db.query(selectQuery, params)
    : await db.query(
      `${selectQuery} LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

  res.json({
    success: true,

    tags: rows,

    pagination: {
      page: fetchAll ? 1 : page,
      limit: fetchAll ? Math.max(total, 1) : limit,
      total,
      totalPages: fetchAll
        ? 1
        : Math.ceil(total / limit),
    },
  });
});

// ============================================
// GET SINGLE TAG
// ============================================

export const getTag = asyncHandler(async (req, res) => {
  const id = validId(req.params.id);

  if (!id) {
    return res.status(400).json({
      success: false,
      message: 'Invalid tag ID.',
    });
  }

  const tag = await findTag(id);

  if (!tag) {
    return res.status(404).json({
      success: false,
      message: 'Tag not found.',
    });
  }

  res.json({
    success: true,
    tag,
  });
});

// ============================================
// CREATE TAG
// ============================================

export const createTag = asyncHandler(async (req, res) => {
  const name = String(req.body.name || '').trim();

  if (!name || name.length > 80) {
    return res.status(400).json({
      success: false,
      message: 'Tag name is required and must not exceed 80 characters.',
    });
  }

  const slugSource = req.body.slug || name;

  const slug = await createUniqueSlug(
    db,
    'tags',
    slugSource
  );

  const [result] = await db.query(
    `INSERT INTO tags (name, slug)
     VALUES (?, ?)`,
    [name, slug]
  );

  await logActivity({
    userId: req.user.id,
    action: 'tag.created',
    entityType: 'tag',
    entityId: result.insertId,
    meta: { name, slug },
    ip: req.ip,
  });

  const tag = await findTag(result.insertId);

  res.status(201).json({
    success: true,
    message: 'Tag created successfully.',
    tag,
  });
});

// ============================================
// UPDATE TAG
// ============================================

export const updateTag = asyncHandler(async (req, res) => {
  const id = validId(req.params.id);

  if (!id) {
    return res.status(400).json({
      success: false,
      message: 'Invalid tag ID.',
    });
  }

  const existing = await findTag(id);

  if (!existing) {
    return res.status(404).json({
      success: false,
      message: 'Tag not found.',
    });
  }

  const updates = [];
  const values = [];

  if (Object.hasOwn(req.body, 'name')) {
    const name = String(req.body.name || '').trim();

    if (!name || name.length > 80) {
      return res.status(400).json({
        success: false,
        message: 'Tag name is required and must not exceed 80 characters.',
      });
    }

    updates.push('name = ?');
    values.push(name);
  }

  if (Object.hasOwn(req.body, 'slug')) {
    const slugSource = String(req.body.slug || '').trim();

    if (!slugSource) {
      return res.status(400).json({
        success: false,
        message: 'Slug cannot be empty.',
      });
    }

    const slug = await createUniqueSlug(
      db,
      'tags',
      slugSource,
      id
    );

    updates.push('slug = ?');
    values.push(slug);
  }

  if (!updates.length) {
    return res.status(400).json({
      success: false,
      message: 'No valid tag fields were provided.',
    });
  }

  await db.query(
    `UPDATE tags
     SET ${updates.join(', ')}
     WHERE id = ?`,
    [...values, id]
  );

  await logActivity({
    userId: req.user.id,
    action: 'tag.updated',
    entityType: 'tag',
    entityId: id,
    meta: { fields: Object.keys(req.body) },
    ip: req.ip,
  });

  res.json({
    success: true,
    message: 'Tag updated successfully.',
    tag: await findTag(id),
  });
});

// ============================================
// DELETE TAG
// ============================================

export const deleteTag = asyncHandler(async (req, res) => {
  const id = validId(req.params.id);

  if (!id) {
    return res.status(400).json({
      success: false,
      message: 'Invalid tag ID.',
    });
  }

  const tag = await findTag(id);

  if (!tag) {
    return res.status(404).json({
      success: false,
      message: 'Tag not found.',
    });
  }

  // article_tags has ON DELETE CASCADE.
  // Deleting a tag also removes its article associations.
  await db.query(
    'DELETE FROM tags WHERE id = ?',
    [id]
  );

  await logActivity({
    userId: req.user.id,
    action: 'tag.deleted',
    entityType: 'tag',
    entityId: id,
    meta: {
      name: tag.name,
      removedArticleAssociations: Number(tag.article_count),
    },
    ip: req.ip,
  });

  res.json({
    success: true,
    message: 'Tag deleted successfully.',
    removedArticleAssociations: Number(tag.article_count),
  });
});