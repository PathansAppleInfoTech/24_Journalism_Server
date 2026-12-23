import pool from '../config/db.js';
import { randomBytes, createHash } from 'node:crypto';

const VISITOR_COOKIE = '24j_article_visitor';
const VISITOR_COOKIE_MAX_AGE = 365 * 24 * 60 * 60 * 1000;

const parseId = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const cleanText = (value) => {
  return typeof value === 'string'
    ? value.replace(/\0/g, '').trim()
    : '';
};

const sendError = (res, status, message) => {
  return res.status(status).json({
    success: false,
    message
  });
};

const parseDate = (value) => {
  if (!value) return null;

  const dateString = cleanText(value);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
    return undefined;
  }

  const date = new Date(`${dateString}T00:00:00.000Z`);

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== dateString
  ) {
    return undefined;
  }

  return dateString;
};

const getDateFilters = (query, tableAlias = 'av') => {
  const dateFrom = parseDate(query.date_from);
  const dateTo = parseDate(query.date_to);

  if (dateFrom === undefined || dateTo === undefined) {
    return {
      error: 'Dates must use YYYY-MM-DD format.'
    };
  }

  if (dateFrom && dateTo && dateFrom > dateTo) {
    return {
      error: 'date_from cannot be later than date_to.'
    };
  }

  const conditions = [];
  const params = [];

  if (dateFrom) {
    conditions.push(`${tableAlias}.viewed_at >= ?`);
    params.push(`${dateFrom} 00:00:00`);
  }

  if (dateTo) {
    conditions.push(
      `${tableAlias}.viewed_at < DATE_ADD(?, INTERVAL 1 DAY)`
    );
    params.push(`${dateTo} 00:00:00`);
  }

  return {
    whereClause: conditions.length
      ? `WHERE ${conditions.join(' AND ')}`
      : '',
    params
  };
};

const parseLimit = (value, defaultValue = 10) => {
  const parsed = Number.parseInt(value, 10);

  if (!Number.isInteger(parsed) || parsed < 1) {
    return defaultValue;
  }

  return Math.min(parsed, 100);
};

/*
|--------------------------------------------------------------------------
| PUBLIC VISITOR IDENTIFICATION
|--------------------------------------------------------------------------
| An anonymous first-party cookie is used to calculate unique visitors.
| The raw cookie token is never stored in the database.
|--------------------------------------------------------------------------
*/

const getVisitorHash = (req, res) => {
  let token = req.cookies?.[VISITOR_COOKIE];

  if (!token || !/^[a-f0-9]{64}$/.test(token)) {
    token = randomBytes(32).toString('hex');

    res.cookie(VISITOR_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: VISITOR_COOKIE_MAX_AGE,
      path: '/api/article-analytics'
    });
  }

  return createHash('sha256')
    .update(token)
    .digest('hex');
};

/*
|--------------------------------------------------------------------------
| PUBLIC: RECORD ARTICLE VIEW
|--------------------------------------------------------------------------
| Only published articles can be tracked.
| This records in article_views only. It does not increment views_count.
|--------------------------------------------------------------------------
*/

export const recordArticleView = async (req, res) => {
  let connection;

  try {
    const articleId = parseId(req.body?.article_id);

    if (!articleId) {
      return sendError(
        res,
        400,
        'A valid article_id is required.'
      );
    }

    const visitorHash = getVisitorHash(req, res);

    const referrer = cleanText(
      req.get('referer') || ''
    ).slice(0, 255) || null;

    connection = await pool.getConnection();

    await connection.beginTransaction();

    // Check published article.
    const [articles] = await connection.execute(
      `
        SELECT id
        FROM articles
        WHERE id = ?
          AND status = 'published'
          AND published_at IS NOT NULL
          AND published_at <= NOW()
        LIMIT 1
      `,
      [articleId]
    );

    if (!articles.length) {
      await connection.rollback();

      return sendError(
        res,
        404,
        'Published article not found.'
      );
    }

    // Insert only if this visitor has not viewed
    // this article previously.
    const [result] = await connection.execute(
      `
        INSERT IGNORE INTO article_views (
          visitor_hash,
          referrer,
          viewed_at,
          article_id
        )
        VALUES (?, ?, NOW(), ?)
      `,
      [
        visitorHash,
        referrer,
        articleId
      ]
    );

    const isNewView = result.affectedRows === 1;

    // Increment the article count ONLY for a new view.
    if (isNewView) {
      await connection.execute(
        `
          UPDATE articles
          SET views_count = views_count + 1
          WHERE id = ?
        `,
        [articleId]
      );
    }

    await connection.commit();

    return res.status(isNewView ? 201 : 200).json({
      success: true,
      message: isNewView
        ? 'Article view recorded.'
        : 'This visitor has already viewed this article.',
      data: {
        article_id: articleId,
        tracked: isNewView,
        already_viewed: !isNewView
      }
    });

  } catch (error) {
    if (connection) {
      await connection.rollback();
    }

    console.error('Record article view error:', error);

    return sendError(
      res,
      500,
      'Unable to record article view.'
    );

  } finally {
    if (connection) {
      connection.release();
    }
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: ANALYTICS OVERVIEW
|--------------------------------------------------------------------------
| Returns:
| - Summary statistics
| - Daily views
| - Top 10 viewed articles
|--------------------------------------------------------------------------
*/

export const getArticleAnalyticsOverview = async (req, res) => {
  try {
    const filters = getDateFilters(req.query);

    if (filters.error) {
      return sendError(res, 400, filters.error);
    }

    const { whereClause, params } = filters;

    const [
      [statsRows],
      [dailyRows],
      [topArticleRows]
    ] = await Promise.all([

      // 1. Overall statistics
      pool.execute(
        `
          SELECT
            COUNT(*) AS total_views,
            COUNT(DISTINCT av.visitor_hash) AS unique_visitors,
            COUNT(DISTINCT av.article_id) AS articles_viewed,
            COUNT(DISTINCT DATE(av.viewed_at)) AS active_days
          FROM article_views av
          ${whereClause}
        `,
        params
      ),

      // 2. Daily views
      // DATE() is used consistently in SELECT, GROUP BY and ORDER BY.
      pool.execute(
        `
          SELECT
            DATE(av.viewed_at) AS date,
            COUNT(*) AS views,
            COUNT(DISTINCT av.visitor_hash) AS unique_visitors
          FROM article_views av
          ${whereClause}
          GROUP BY DATE(av.viewed_at)
          ORDER BY DATE(av.viewed_at) ASC
        `,
        params
      ),

      // 3. Top 10 viewed articles
      pool.execute(
        `
          SELECT
            a.id,
            a.title,
            a.slug,
            c.name AS category_name,
            COUNT(av.id) AS views,
            COUNT(DISTINCT av.visitor_hash) AS unique_visitors
          FROM article_views av
          INNER JOIN articles a
            ON a.id = av.article_id
          LEFT JOIN categories c
            ON c.id = a.category_id
          ${whereClause}
          GROUP BY
            a.id,
            a.title,
            a.slug,
            c.name
          ORDER BY views DESC, a.id DESC
          LIMIT 10
        `,
        params
      )
    ]);

    return res.json({
      success: true,
      data: {
        stats: statsRows[0],
        daily_views: dailyRows,
        top_articles: topArticleRows
      }
    });
  } catch (error) {
    console.error('Get article analytics overview error:', error);

    return sendError(
      res,
      500,
      'Unable to load article analytics.'
    );
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: DAILY ARTICLE VIEWS
|--------------------------------------------------------------------------
*/

export const getDailyArticleViews = async (req, res) => {
  try {
    const filters = getDateFilters(req.query);

    if (filters.error) {
      return sendError(res, 400, filters.error);
    }

    const [rows] = await pool.execute(
      `
        SELECT
          DATE(av.viewed_at) AS date,
          COUNT(*) AS views,
          COUNT(DISTINCT av.visitor_hash) AS unique_visitors
        FROM article_views av
        ${filters.whereClause}
        GROUP BY DATE(av.viewed_at)
        ORDER BY DATE(av.viewed_at) ASC
      `,
      filters.params
    );

    return res.json({
      success: true,
      data: {
        daily_views: rows
      }
    });
  } catch (error) {
    console.error('Get daily article views error:', error);

    return sendError(
      res,
      500,
      'Unable to load daily article views.'
    );
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: TOP VIEWED ARTICLES
|--------------------------------------------------------------------------
*/

export const getTopViewedArticles = async (req, res) => {
  try {
    const filters = getDateFilters(req.query);

    if (filters.error) {
      return sendError(res, 400, filters.error);
    }

    const limit = parseLimit(req.query.limit, 10);

    const [rows] = await pool.execute(
      `
        SELECT
          a.id,
          a.title,
          a.slug,
          a.status,
          c.name AS category_name,
          COUNT(av.id) AS views,
          COUNT(DISTINCT av.visitor_hash) AS unique_visitors,
          MAX(av.viewed_at) AS last_viewed_at
        FROM article_views av
        INNER JOIN articles a
          ON a.id = av.article_id
        LEFT JOIN categories c
          ON c.id = a.category_id
        ${filters.whereClause}
        GROUP BY
          a.id,
          a.title,
          a.slug,
          a.status,
          c.name
        ORDER BY views DESC, a.id DESC
        LIMIT ?
      `,
      [...filters.params, limit]
    );

    return res.json({
      success: true,
      data: {
        articles: rows
      }
    });
  } catch (error) {
    console.error('Get top viewed articles error:', error);

    return sendError(
      res,
      500,
      'Unable to load popular articles.'
    );
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: SINGLE ARTICLE ANALYTICS
|--------------------------------------------------------------------------
| Returns:
| - Article information
| - Summary statistics
| - Daily views for this article
| - Top referrers
|--------------------------------------------------------------------------
*/

export const getArticleAnalyticsById = async (req, res) => {
  try {
    const articleId = parseId(req.params.articleId);

    if (!articleId) {
      return sendError(res, 400, 'Invalid article ID.');
    }

    const filters = getDateFilters(req.query);

    if (filters.error) {
      return sendError(res, 400, filters.error);
    }

    // Get article information.
    const [articleRows] = await pool.execute(
      `
        SELECT
          a.id,
          a.title,
          a.slug,
          a.status,
          a.published_at,
          c.name AS category_name
        FROM articles a
        LEFT JOIN categories c
          ON c.id = a.category_id
        WHERE a.id = ?
        LIMIT 1
      `,
      [articleId]
    );

    if (!articleRows.length) {
      return sendError(res, 404, 'Article not found.');
    }

    // Add the article ID to the date filters.
    const conditions = ['av.article_id = ?'];

    if (filters.whereClause) {
      conditions.push(
        filters.whereClause.replace(/^WHERE\s+/i, '')
      );
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;

    const params = [
      articleId,
      ...filters.params
    ];

    const [
      [statsRows],
      [dailyRows],
      [referrerRows]
    ] = await Promise.all([

      // 1. Statistics for this article.
      pool.execute(
        `
          SELECT
            COUNT(*) AS total_views,
            COUNT(DISTINCT av.visitor_hash) AS unique_visitors,
            MIN(av.viewed_at) AS first_viewed_at,
            MAX(av.viewed_at) AS last_viewed_at
          FROM article_views av
          ${whereClause}
        `,
        params
      ),

      // 2. Daily views for this article.
      pool.execute(
        `
          SELECT
            DATE(av.viewed_at) AS date,
            COUNT(*) AS views,
            COUNT(DISTINCT av.visitor_hash) AS unique_visitors
          FROM article_views av
          ${whereClause}
          GROUP BY DATE(av.viewed_at)
          ORDER BY DATE(av.viewed_at) ASC
        `,
        params
      ),

      // 3. Top referrers for this article.
      pool.execute(
        `
          SELECT
            COALESCE(
              NULLIF(TRIM(av.referrer), ''),
              'Direct / Unknown'
            ) AS referrer,
            COUNT(*) AS views
          FROM article_views av
          ${whereClause}
          GROUP BY
            COALESCE(
              NULLIF(TRIM(av.referrer), ''),
              'Direct / Unknown'
            )
          ORDER BY views DESC
          LIMIT 10
        `,
        params
      )
    ]);

    return res.json({
      success: true,
      data: {
        article: articleRows[0],
        stats: statsRows[0],
        daily_views: dailyRows,
        referrers: referrerRows
      }
    });
  } catch (error) {
    console.error('Get article analytics by ID error:', error);

    return sendError(
      res,
      500,
      'Unable to load article analytics.'
    );
  }
};