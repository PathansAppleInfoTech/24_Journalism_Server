import db from '../config/db.js';
import { createUniqueSlug } from '../utils/slug.js';
import { logActivity } from '../services/activityService.js';

const asyncHandler = (fn) => (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch(next);

const validId = (value) => {
    const id = Number(value);

    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

function parseBoolean(value, defaultValue) {
    if (value === undefined) return defaultValue;

    if (
        value === true ||
        value === 1 ||
        value === '1' ||
        value === 'true'
    ) return true;

    if (
        value === false ||
        value === 0 ||
        value === '0' ||
        value === 'false'
    ) return false;

    return null;
}

function parseOrder(value) {
    const order = Number(value);

    return Number.isSafeInteger(order) ? order : null;
}

async function findCategory(id) {
    const [rows] = await db.query(
        `SELECT
      c.*,
      m.url AS image_url,
      (SELECT COUNT(*) FROM articles a WHERE a.category_id = c.id)
        AS article_count,
      (SELECT COUNT(*) FROM articles a
       WHERE a.category_id = c.id AND a.status = 'published')
        AS published_article_count

    FROM categories c

    LEFT JOIN media m ON m.id = c.image_media_id

    WHERE c.id = ?
    LIMIT 1`,
        [id]
    );

    return rows[0] || null;
}

async function validateCategoryImage(mediaId) {
    if (mediaId === null) return true;

    const id = validId(mediaId);

    if (!id) return false;

    const [rows] = await db.query(
        `SELECT id
     FROM media
     WHERE id = ? AND type = 'image'
     LIMIT 1`,
        [id]
    );

    return rows.length > 0;
}

// ============================================
// GET CATEGORIES
// ============================================

// ============================================
// GET CATEGORIES
// Supports:
// /admin/categories?page=1&limit=50
// /admin/categories?search=kerala&page=1&limit=50
// /admin/categories?all=1
// ============================================

export const getCategories = asyncHandler(async (req, res) => {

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
    const status = String(req.query.status || "all");

    if (!["all", "active", "inactive"].includes(status)) {
        return res.status(400).json({
            success: false,
            message: "Invalid category status filter.",
        });
    }

    const conditions = [];
    const params = [];

    if (search) {
        conditions.push(
            "(c.name LIKE ? OR c.slug LIKE ? OR c.description LIKE ?)"
        );

        const term = `%${search}%`;

        params.push(term, term, term);
    }

    if (status === "active") {
        conditions.push("c.is_active = 1");
    } else if (status === "inactive") {
        conditions.push("c.is_active = 0");
    }

    const where = conditions.length
        ? `WHERE ${conditions.join(" AND ")}`
        : "";

    const [countRows] = await db.query(
        `SELECT COUNT(*) AS total
     FROM categories c
     ${where}`,
        params
    );

    const total = Number(countRows[0]?.total || 0);
    const offset = (page - 1) * limit;

    const selectQuery = `
    SELECT
      c.*,
      m.url AS image_url,

      (
        SELECT COUNT(*)
        FROM articles a
        WHERE a.category_id = c.id
      ) AS article_count,

      (
        SELECT COUNT(*)
        FROM articles a
        WHERE a.category_id = c.id
          AND a.status = 'published'
      ) AS published_article_count

    FROM categories c

    LEFT JOIN media m
      ON m.id = c.image_media_id

    ${where}

    ORDER BY c.sort_order ASC, c.name ASC
  `;

    const [rows] = fetchAll
        ? await db.query(selectQuery, params)
        : await db.query(
            `${selectQuery} LIMIT ? OFFSET ?`,
            [...params, limit, offset]
        );

    res.json({
        success: true,

        categories: rows.map((category) => ({
            ...category,
            is_active: Boolean(category.is_active),
            show_in_nav: Boolean(category.show_in_nav),
        })),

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
// GET SINGLE CATEGORY
// ============================================

export const getCategory = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid category ID.',
        });
    }

    const category = await findCategory(id);

    if (!category) {
        return res.status(404).json({
            success: false,
            message: 'Category not found.',
        });
    }

    res.json({
        success: true,
        category: {
            ...category,
            is_active: Boolean(category.is_active),
            show_in_nav: Boolean(category.show_in_nav),
        },
    });
});

// ============================================
// CREATE CATEGORY
// ============================================

export const createCategory = asyncHandler(async (req, res) => {
    const name = String(req.body.name || '').trim();

    if (!name || name.length > 100) {
        return res.status(400).json({
            success: false,
            message: 'Category name is required and must not exceed 100 characters.',
        });
    }

    const description =
        req.body.description == null
            ? null
            : String(req.body.description).trim();

    const showInNav = parseBoolean(req.body.show_in_nav, true);
    const isActive = parseBoolean(req.body.is_active, true);
    const sortOrder =
        req.body.sort_order === undefined
            ? 0
            : parseOrder(req.body.sort_order);

    if (showInNav === null || isActive === null || sortOrder === null) {
        return res.status(400).json({
            success: false,
            message: 'Invalid category settings.',
        });
    }

    const imageMediaId = req.body.image_media_id ?? null;

    if (!(await validateCategoryImage(imageMediaId))) {
        return res.status(400).json({
            success: false,
            message: 'Selected category image is invalid.',
        });
    }

    const slugSource = req.body.slug || name;

    const slug = await createUniqueSlug(
        db,
        'categories',
        slugSource
    );

    const [result] = await db.query(
        `INSERT INTO categories (
      name,
      slug,
      description,
      sort_order,
      show_in_nav,
      is_active,
      created_at,
      updated_at,
      image_media_id
    )
    VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW(), ?)`,
        [
            name,
            slug,
            description,
            sortOrder,
            showInNav ? 1 : 0,
            isActive ? 1 : 0,
            imageMediaId,
        ]
    );

    await logActivity({
        userId: req.user.id,
        action: 'category.created',
        entityType: 'category',
        entityId: result.insertId,
        meta: { name, slug },
        ip: req.ip,
    });

    const category = await findCategory(result.insertId);

    res.status(201).json({
        success: true,
        message: 'Category created successfully.',
        category,
    });
});

// ============================================
// UPDATE CATEGORY
// ============================================

export const updateCategory = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid category ID.',
        });
    }

    const existing = await findCategory(id);

    if (!existing) {
        return res.status(404).json({
            success: false,
            message: 'Category not found.',
        });
    }

    const updates = [];
    const values = [];

    if (Object.hasOwn(req.body, 'name')) {
        const name = String(req.body.name || '').trim();

        if (!name || name.length > 100) {
            return res.status(400).json({
                success: false,
                message: 'Invalid category name.',
            });
        }

        updates.push('name = ?');
        values.push(name);
    }

    if (Object.hasOwn(req.body, 'description')) {
        updates.push('description = ?');
        values.push(
            req.body.description == null
                ? null
                : String(req.body.description).trim()
        );
    }

    if (Object.hasOwn(req.body, 'slug')) {
        const source = String(req.body.slug || '').trim();

        if (!source) {
            return res.status(400).json({
                success: false,
                message: 'Slug cannot be empty.',
            });
        }

        const slug = await createUniqueSlug(
            db,
            'categories',
            source,
            id
        );

        updates.push('slug = ?');
        values.push(slug);
    }

    if (Object.hasOwn(req.body, 'sort_order')) {
        const order = parseOrder(req.body.sort_order);

        if (order === null) {
            return res.status(400).json({
                success: false,
                message: 'Invalid display order.',
            });
        }

        updates.push('sort_order = ?');
        values.push(order);
    }

    if (Object.hasOwn(req.body, 'show_in_nav')) {
        const value = parseBoolean(req.body.show_in_nav);

        if (value === null) {
            return res.status(400).json({
                success: false,
                message: 'Invalid navigation visibility value.',
            });
        }

        updates.push('show_in_nav = ?');
        values.push(value ? 1 : 0);
    }

    if (Object.hasOwn(req.body, 'is_active')) {
        const value = parseBoolean(req.body.is_active);

        if (value === null) {
            return res.status(400).json({
                success: false,
                message: 'Invalid category status.',
            });
        }

        updates.push('is_active = ?');
        values.push(value ? 1 : 0);
    }

    if (Object.hasOwn(req.body, 'image_media_id')) {
        const imageId = req.body.image_media_id;

        if (!(await validateCategoryImage(imageId))) {
            return res.status(400).json({
                success: false,
                message: 'Selected category image is invalid.',
            });
        }

        updates.push('image_media_id = ?');
        values.push(imageId);
    }

    if (!updates.length) {
        return res.status(400).json({
            success: false,
            message: 'No category fields were provided.',
        });
    }

    updates.push('updated_at = NOW()');

    await db.query(
        `UPDATE categories
     SET ${updates.join(', ')}
     WHERE id = ?`,
        [...values, id]
    );

    await logActivity({
        userId: req.user.id,
        action: 'category.updated',
        entityType: 'category',
        entityId: id,
        meta: { fields: Object.keys(req.body) },
        ip: req.ip,
    });

    const category = await findCategory(id);

    res.json({
        success: true,
        message: 'Category updated successfully.',
        category,
    });
});

// ============================================
// UPDATE CATEGORY STATUS
// ============================================

export const updateCategoryStatus = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);
    const isActive = parseBoolean(req.body.is_active);

    if (!id || isActive === null) {
        return res.status(400).json({
            success: false,
            message: 'Valid category ID and status are required.',
        });
    }

    const [existing] = await db.query(
        'SELECT id FROM categories WHERE id = ? LIMIT 1',
        [id]
    );

    if (!existing.length) {
        return res.status(404).json({
            success: false,
            message: 'Category not found.',
        });
    }

    await db.query(
        `UPDATE categories
     SET is_active = ?, updated_at = NOW()
     WHERE id = ?`,
        [isActive ? 1 : 0, id]
    );

    await logActivity({
        userId: req.user.id,
        action: isActive ? 'category.activated' : 'category.deactivated',
        entityType: 'category',
        entityId: id,
        meta: { is_active: isActive },
        ip: req.ip,
    });

    res.json({
        success: true,
        message: isActive
            ? 'Category activated successfully.'
            : 'Category deactivated successfully.',
    });
});

// ============================================
// REORDER CATEGORIES
// ============================================

export const reorderCategories = asyncHandler(async (req, res) => {
    const items = req.body.items;

    if (!Array.isArray(items) || items.length === 0 || items.length > 500) {
        return res.status(400).json({
            success: false,
            message: 'A valid category items array is required.',
        });
    }

    const normalized = [];
    const ids = new Set();

    for (const item of items) {
        const id = validId(item?.id);
        const sortOrder = parseOrder(item?.sort_order);

        if (!id || sortOrder === null || ids.has(id)) {
            return res.status(400).json({
                success: false,
                message: 'Each category must have a unique valid ID and display order.',
            });
        }

        ids.add(id);
        normalized.push({ id, sortOrder });
    }

    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        const placeholders = normalized.map(() => '?').join(',');

        const [existing] = await connection.query(
            `SELECT id FROM categories WHERE id IN (${placeholders}) FOR UPDATE`,
            normalized.map((item) => item.id)
        );

        if (existing.length !== normalized.length) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: 'One or more categories do not exist.',
            });
        }

        for (const item of normalized) {
            await connection.query(
                `UPDATE categories
         SET sort_order = ?, updated_at = NOW()
         WHERE id = ?`,
                [item.sortOrder, item.id]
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
        action: 'category.reordered',
        entityType: 'category',
        meta: { categoryCount: normalized.length },
        ip: req.ip,
    });

    res.json({
        success: true,
        message: 'Category order updated successfully.',
    });
});

// ============================================
// DELETE CATEGORY
// ============================================

export const deleteCategory = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid category ID.',
        });
    }

    const [rows] = await db.query(
        `SELECT
      c.id,
      c.name,
      (SELECT COUNT(*) FROM articles a WHERE a.category_id = c.id)
        AS article_count
     FROM categories c
     WHERE c.id = ?
     LIMIT 1`,
        [id]
    );

    const category = rows[0];

    if (!category) {
        return res.status(404).json({
            success: false,
            message: 'Category not found.',
        });
    }

    const articleCount = Number(category.article_count);

    if (articleCount > 0) {
        return res.status(409).json({
            success: false,
            code: 'CATEGORY_IN_USE',
            message: `This category is assigned to ${articleCount} article(s). Reassign those articles before deleting it.`,
            articleCount,
        });
    }

    await db.query(
        'DELETE FROM categories WHERE id = ?',
        [id]
    );

    await logActivity({
        userId: req.user.id,
        action: 'category.deleted',
        entityType: 'category',
        entityId: id,
        meta: { name: category.name },
        ip: req.ip,
    });

    res.json({
        success: true,
        message: 'Category deleted successfully.',
    });
});


const sendError = (res, status, message) => {
    return res.status(status).json({
        success: false,
        message
    });
};

// Shared query: only count articles that are currently published.
const categorySelect = `
  SELECT
    c.id,
    c.name,
    c.slug,
    c.description,
    c.sort_order,
    c.show_in_nav,
    c.image_media_id,
    m.url AS image_url,
    m.thumb_url AS image_thumb_url,
    m.alt_text AS image_alt_text,
    COALESCE(article_counts.article_count, 0) AS article_count
  FROM categories c

  LEFT JOIN media m
    ON m.id = c.image_media_id

  LEFT JOIN (
    SELECT
      category_id,
      COUNT(*) AS article_count
    FROM articles
    WHERE status = 'published'
      AND published_at IS NOT NULL
      AND published_at <= NOW()
    GROUP BY category_id
  ) article_counts
    ON article_counts.category_id = c.id
`;

/*
|--------------------------------------------------------------------------
| PUBLIC: GET ALL ACTIVE CATEGORIES
|--------------------------------------------------------------------------
| Includes active categories even when they are not in the navigation.
|--------------------------------------------------------------------------
*/

export const getPublicCategories = async (req, res) => {
    try {
        const [categories] = await db.execute(`
      ${categorySelect}
      WHERE c.is_active = 1
      ORDER BY c.sort_order ASC, c.name ASC
    `);

        return res.json({
            success: true,
            data: {
                categories
            }
        });
    } catch (error) {
        console.error('Get public categories error:', error);

        return sendError(
            res,
            500,
            'Unable to load categories.'
        );
    }
};

/*
|--------------------------------------------------------------------------
| PUBLIC: GET NAVIGATION CATEGORIES
|--------------------------------------------------------------------------
| Only active categories with show_in_nav = 1.
|--------------------------------------------------------------------------
*/

export const getPublicNavigationCategories = async (req, res) => {
    try {
        const [categories] = await db.execute(`
      ${categorySelect}
      WHERE c.is_active = 1
        AND c.show_in_nav = 1
      ORDER BY c.sort_order ASC, c.name ASC
    `);

        return res.json({
            success: true,
            data: {
                categories
            }
        });
    } catch (error) {
        console.error('Get navigation categories error:', error);

        return sendError(
            res,
            500,
            'Unable to load navigation categories.'
        );
    }
};

/*
|--------------------------------------------------------------------------
| PUBLIC: GET CATEGORY BY SLUG
|--------------------------------------------------------------------------
*/

export const getPublicCategoryBySlug = async (req, res) => {
    try {
        const slug = String(req.params.slug || '').trim();

        if (!slug || slug.length > 120) {
            return sendError(res, 400, 'Invalid category slug.');
        }

        const [categories] = await db.execute(
            `
        ${categorySelect}
        WHERE c.slug = ?
          AND c.is_active = 1
        LIMIT 1
      `,
            [slug]
        );

        if (!categories.length) {
            return sendError(res, 404, 'Category not found.');
        }

        return res.json({
            success: true,
            data: {
                category: categories[0]
            }
        });
    } catch (error) {
        console.error('Get public category by slug error:', error);

        return sendError(
            res,
            500,
            'Unable to load category.'
        );
    }
};