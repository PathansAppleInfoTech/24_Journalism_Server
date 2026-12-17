import pool from '../config/db.js';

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
    const [categories] = await pool.execute(`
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
    const [categories] = await pool.execute(`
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

    const [categories] = await pool.execute(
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