import db from '../config/db.js';
import { logActivity } from '../services/activityService.js';

const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

const validId = (value) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

// Check effective permission, including user overrides.
async function hasPermission(user, permissionKey) {
  if (user.role === 'super_admin') {
    return true;
  }

  const [rows] = await db.query(
    `SELECT
      CASE
        WHEN up.id IS NOT NULL THEN up.granted
        WHEN rp.permission_id IS NOT NULL THEN 1
        ELSE 0
      END AS allowed

    FROM permissions p

    LEFT JOIN role_permissions rp
      ON rp.permission_id = p.id
      AND rp.role_id = ?

    LEFT JOIN (
      SELECT permission_id, MAX(id) AS latest_id
      FROM user_permissions
      WHERE user_id = ?
      GROUP BY permission_id
    ) latest
      ON latest.permission_id = p.id

    LEFT JOIN user_permissions up
      ON up.id = latest.latest_id

    WHERE p.\`key\` = ?
    LIMIT 1`,
    [user.role_id, user.id, permissionKey]
  );

  return Boolean(rows[0]?.allowed);
}

async function canEditArticle(user, article) {
  const canEditAny = await hasPermission(
    user,
    'articles.update_any'
  );

  if (canEditAny) return true;

  const canEditOwn = await hasPermission(
    user,
    'articles.update_own'
  );

  return canEditOwn && Number(article.author_id) === Number(user.id);
}

// ============================================
// GET TAGS ASSIGNED TO ARTICLE
// ============================================

export const getArticleTags = asyncHandler(async (req, res) => {
  const articleId = validId(req.params.articleId);

  if (!articleId) {
    return res.status(400).json({
      success: false,
      message: 'Invalid article ID.',
    });
  }

  const [articles] = await db.query(
    'SELECT id, title, slug FROM articles WHERE id = ? LIMIT 1',
    [articleId]
  );

  if (!articles.length) {
    return res.status(404).json({
      success: false,
      message: 'Article not found.',
    });
  }

  const [tags] = await db.query(
    `SELECT t.id, t.name, t.slug

     FROM article_tags at

     INNER JOIN tags t
       ON t.id = at.tag_id

     WHERE at.article_id = ?

     ORDER BY t.name ASC`,
    [articleId]
  );

  res.json({
    success: true,
    article: articles[0],
    tags,
  });
});

// ============================================
// REPLACE ARTICLE TAG ASSIGNMENTS
// ============================================

export const updateArticleTags = asyncHandler(async (req, res) => {
  const articleId = validId(req.params.articleId);
  const tagIds = req.body.tag_ids;

  if (
    !articleId ||
    !Array.isArray(tagIds) ||
    tagIds.length > 100
  ) {
    return res.status(400).json({
      success: false,
      message: 'A valid article ID and tag_ids array are required.',
    });
  }

  const normalizedIds = tagIds.map(validId);

  if (
    normalizedIds.some((id) => !id) ||
    new Set(normalizedIds).size !== normalizedIds.length
  ) {
    return res.status(400).json({
      success: false,
      message: 'Tag IDs must be valid and unique.',
    });
  }

  const [articles] = await db.query(
    `SELECT id, title, author_id
     FROM articles
     WHERE id = ?
     LIMIT 1`,
    [articleId]
  );

  const article = articles[0];

  if (!article) {
    return res.status(404).json({
      success: false,
      message: 'Article not found.',
    });
  }

  if (!(await canEditArticle(req.user, article))) {
    return res.status(403).json({
      success: false,
      message: 'You do not have permission to update tags for this article.',
    });
  }

  if (normalizedIds.length) {
    const placeholders = normalizedIds.map(() => '?').join(',');

    const [existingTags] = await db.query(
      `SELECT id FROM tags WHERE id IN (${placeholders})`,
      normalizedIds
    );

    if (existingTags.length !== normalizedIds.length) {
      return res.status(400).json({
        success: false,
        message: 'One or more selected tags do not exist.',
      });
    }
  }

  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();

    // Replace all current tag assignments.
    await connection.query(
      'DELETE FROM article_tags WHERE article_id = ?',
      [articleId]
    );

    for (const tagId of normalizedIds) {
      await connection.query(
        `INSERT INTO article_tags (article_id, tag_id)
         VALUES (?, ?)`,
        [articleId, tagId]
      );
    }

    await connection.commit();

  } catch (error) {
    await connection.rollback();
    throw error;

  } finally {
    connection.release();
  }

  await logActivity({
    userId: req.user.id,
    action: 'article.tags_updated',
    entityType: 'article',
    entityId: articleId,
    meta: {
      tagIds: normalizedIds,
    },
    ip: req.ip,
  });

  res.json({
    success: true,
    message: 'Article tags updated successfully.',
    tagIds: normalizedIds,
  });
});