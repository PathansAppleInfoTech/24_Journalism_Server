import pool from '../config/db.js';
import { logActivity } from '../services/activityService.js';

const validStatuses = ['pending', 'approved', 'rejected'];

const parseId = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const parsePagination = (query) => {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(
    100,
    Math.max(1, Number.parseInt(query.limit, 10) || 20)
  );

  return {
    page,
    limit,
    offset: (page - 1) * limit
  };
};

const isValidEmail = (email) => {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
};

const cleanText = (value) => {
  return String(value ?? '').replace(/\0/g, '').trim();
};

const sendError = (res, status, message) => {
  return res.status(status).json({
    success: false,
    message
  });
};

/*
|--------------------------------------------------------------------------
| ADMIN: GET COMMENTS
|--------------------------------------------------------------------------
*/

export const getAdminComments = async (req, res) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const status = cleanText(req.query.status || 'all');
    const search = cleanText(req.query.search || '');

    if (status !== 'all' && !validStatuses.includes(status)) {
      return sendError(res, 400, 'Invalid comment status.');
    }

    const conditions = [];
    const params = [];

    if (status !== 'all') {
      conditions.push('c.status = ?');
      params.push(status);
    }

    if (search) {
      conditions.push(`
        (
          c.name LIKE ?
          OR c.email LIKE ?
          OR c.body LIKE ?
          OR a.title LIKE ?
        )
      `);

      const searchTerm = `%${search}%`;
      params.push(searchTerm, searchTerm, searchTerm, searchTerm);
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(' AND ')}`
      : '';

    const [countRows] = await pool.execute(
      `
        SELECT COUNT(*) AS total
        FROM comments c
        LEFT JOIN articles a ON a.id = c.article_id
        ${whereClause}
      `,
      params
    );

    const [comments] = await pool.execute(
      `
        SELECT
          c.id,
          c.name,
          c.email,
          c.body,
          c.status,
          c.article_id,
          c.created_at,
          c.updated_at,
          a.title AS article_title,
          a.slug AS article_slug
        FROM comments c
        LEFT JOIN articles a ON a.id = c.article_id
        ${whereClause}
        ORDER BY c.created_at DESC, c.id DESC
        LIMIT ? OFFSET ?
      `,
      [...params, limit, offset]
    );

    const [statusCounts] = await pool.execute(`
      SELECT
        COUNT(*) AS total,
        SUM(status = 'pending') AS pending,
        SUM(status = 'approved') AS approved,
        SUM(status = 'rejected') AS rejected
      FROM comments
    `);

    return res.json({
      success: true,
      data: {
        comments,
        stats: statusCounts[0],
        pagination: {
          page,
          limit,
          total: countRows[0].total,
          totalPages: Math.ceil(countRows[0].total / limit)
        }
      }
    });
  } catch (error) {
    console.error('Get admin comments error:', error);
    return sendError(res, 500, 'Unable to load comments.');
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: GET SINGLE COMMENT
|--------------------------------------------------------------------------
*/

export const getAdminCommentById = async (req, res) => {
  try {
    const id = parseId(req.params.id);

    if (!id) {
      return sendError(res, 400, 'Invalid comment ID.');
    }

    const [rows] = await pool.execute(
      `
        SELECT
          c.*,
          a.title AS article_title,
          a.slug AS article_slug
        FROM comments c
        LEFT JOIN articles a ON a.id = c.article_id
        WHERE c.id = ?
        LIMIT 1
      `,
      [id]
    );

    if (!rows.length) {
      return sendError(res, 404, 'Comment not found.');
    }

    return res.json({
      success: true,
      data: rows[0]
    });
  } catch (error) {
    console.error('Get comment error:', error);
    return sendError(res, 500, 'Unable to load comment.');
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: MODERATE COMMENT
|--------------------------------------------------------------------------
*/

export const updateCommentStatus = async (req, res) => {
  try {
    const id = parseId(req.params.id);
    const status = cleanText(req.body.status);

    if (!id) {
      return sendError(res, 400, 'Invalid comment ID.');
    }

    if (!validStatuses.includes(status)) {
      return sendError(res, 400, 'Invalid comment status.');
    }

    const [existing] = await pool.execute(
      `
        SELECT id, name, status, article_id
        FROM comments
        WHERE id = ?
        LIMIT 1
      `,
      [id]
    );

    if (!existing.length) {
      return sendError(res, 404, 'Comment not found.');
    }

    const oldStatus = existing[0].status;

    await pool.execute(
      `
        UPDATE comments
        SET status = ?, updated_at = NOW()
        WHERE id = ?
      `,
      [status, id]
    );

    await logActivity({
      userId: req.user.id,
      action: 'comment.status_updated',
      entityType: 'comment',
      entityId: id,
      meta: {
        previousStatus: oldStatus,
        newStatus: status
      },
      ip: req.ip
    });

    return res.json({
      success: true,
      message: `Comment ${status} successfully.`,
      data: {
        id,
        status
      }
    });
  } catch (error) {
    console.error('Update comment status error:', error);
    return sendError(res, 500, 'Unable to update comment status.');
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: DELETE COMMENT
|--------------------------------------------------------------------------
*/

export const deleteComment = async (req, res) => {
  try {
    const id = parseId(req.params.id);

    if (!id) {
      return sendError(res, 400, 'Invalid comment ID.');
    }

    const [existing] = await pool.execute(
      `
        SELECT id, name, article_id
        FROM comments
        WHERE id = ?
        LIMIT 1
      `,
      [id]
    );

    if (!existing.length) {
      return sendError(res, 404, 'Comment not found.');
    }

    await pool.execute(
      'DELETE FROM comments WHERE id = ?',
      [id]
    );

    await logActivity({
      userId: req.user.id,
      action: 'comment.deleted',
      entityType: 'comment',
      entityId: id,
      meta: {
        articleId: existing[0].article_id
      },
      ip: req.ip
    });

    return res.json({
      success: true,
      message: 'Comment deleted successfully.'
    });
  } catch (error) {
    console.error('Delete comment error:', error);
    return sendError(res, 500, 'Unable to delete comment.');
  }
};

/*
|--------------------------------------------------------------------------
| PUBLIC: GET APPROVED COMMENTS FOR AN ARTICLE
|--------------------------------------------------------------------------
*/

export const getPublicArticleComments = async (req, res) => {
  try {
    const articleId = parseId(req.params.articleId);

    if (!articleId) {
      return sendError(res, 400, 'Invalid article ID.');
    }

    const { page, limit, offset } = parsePagination(req.query);

    const [articles] = await pool.execute(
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
      return sendError(res, 404, 'Article not found.');
    }

    const [countRows] = await pool.execute(
      `
        SELECT COUNT(*) AS total
        FROM comments
        WHERE article_id = ?
          AND status = 'approved'
      `,
      [articleId]
    );

    const [comments] = await pool.execute(
      `
        SELECT
          id,
          name,
          body,
          created_at
        FROM comments
        WHERE article_id = ?
          AND status = 'approved'
        ORDER BY created_at ASC, id ASC
        LIMIT ? OFFSET ?
      `,
      [articleId, limit, offset]
    );

    return res.json({
      success: true,
      data: {
        comments,
        pagination: {
          page,
          limit,
          total: countRows[0].total,
          totalPages: Math.ceil(countRows[0].total / limit)
        }
      }
    });
  } catch (error) {
    console.error('Get public comments error:', error);
    return sendError(res, 500, 'Unable to load comments.');
  }
};

/*
|--------------------------------------------------------------------------
| PUBLIC: SUBMIT COMMENT
|--------------------------------------------------------------------------
*/

export const createPublicComment = async (req, res) => {
  try {
    const articleId = parseId(req.body.article_id);
    const name = cleanText(req.body.name);
    const email = cleanText(req.body.email).toLowerCase();
    const body = cleanText(req.body.body);

    if (!articleId) {
      return sendError(res, 400, 'A valid article ID is required.');
    }

    if (!name || name.length > 120) {
      return sendError(res, 400, 'Please enter a valid name.');
    }

    if (!body || body.length > 10000) {
      return sendError(res, 400, 'Please enter a comment under 10,000 characters.');
    }

    if (email && (email.length > 190 || !isValidEmail(email))) {
      return sendError(res, 400, 'Please enter a valid email address.');
    }

    const [articles] = await pool.execute(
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
      return sendError(res, 404, 'Article not found.');
    }

    const [result] = await pool.execute(
      `
        INSERT INTO comments (
          name,
          email,
          body,
          status,
          created_at,
          updated_at,
          article_id
        )
        VALUES (?, ?, ?, 'pending', NOW(), NOW(), ?)
      `,
      [
        name,
        email || null,
        body,
        articleId
      ]
    );

    return res.status(201).json({
      success: true,
      message: 'Your comment has been submitted for approval.',
      data: {
        id: result.insertId,
        status: 'pending'
      }
    });
  } catch (error) {
    console.error('Create public comment error:', error);
    return sendError(res, 500, 'Unable to submit comment.');
  }
};