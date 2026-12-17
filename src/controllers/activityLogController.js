import pool from '../config/db.js';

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

const cleanText = (value) => {
  return typeof value === 'string'
    ? value.replace(/\0/g, '').trim()
    : '';
};

const isValidDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00Z`);

  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
};

const sendError = (res, status, message) => {
  return res.status(status).json({
    success: false,
    message
  });
};

const buildFilters = (query) => {
  const conditions = [];
  const params = [];

  const action = cleanText(query.action);
  const entityType = cleanText(query.entity_type);
  const userId = query.user_id
    ? parseId(query.user_id)
    : null;
  const search = cleanText(query.search);
  const dateFrom = cleanText(query.date_from);
  const dateTo = cleanText(query.date_to);

  if (action) {
    if (action.length > 60) {
      return { error: 'Action filter is too long.' };
    }

    conditions.push('a.action = ?');
    params.push(action);
  }

  if (entityType) {
    if (entityType.length > 40) {
      return { error: 'Entity type filter is too long.' };
    }

    conditions.push('a.entity_type = ?');
    params.push(entityType);
  }

  if (query.user_id && !userId) {
    return { error: 'Invalid user ID filter.' };
  }

  if (userId) {
    conditions.push('a.user_id = ?');
    params.push(userId);
  }

  if (dateFrom) {
    if (!isValidDate(dateFrom)) {
      return { error: 'Invalid date_from. Use YYYY-MM-DD.' };
    }

    conditions.push('a.created_at >= ?');
    params.push(`${dateFrom} 00:00:00`);
  }

  if (dateTo) {
    if (!isValidDate(dateTo)) {
      return { error: 'Invalid date_to. Use YYYY-MM-DD.' };
    }

    conditions.push('a.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(`${dateTo} 00:00:00`);
  }

  if (dateFrom && dateTo && dateFrom > dateTo) {
    return { error: 'date_from cannot be later than date_to.' };
  }

  if (search) {
    if (search.length > 200) {
      return { error: 'Search term is too long.' };
    }

    const term = `%${search}%`;

    conditions.push(`
      (
        a.action LIKE ?
        OR a.entity_type LIKE ?
        OR CAST(a.meta AS CHAR) LIKE ?
        OR a.ip LIKE ?
        OR u.name LIKE ?
        OR u.email LIKE ?
      )
    `);

    params.push(
      term,
      term,
      term,
      term,
      term,
      term
    );
  }

  return {
    whereClause: conditions.length
      ? `WHERE ${conditions.join(' AND ')}`
      : '',
    params
  };
};

/*
|--------------------------------------------------------------------------
| ADMIN: GET ACTIVITY LOG STATISTICS
|--------------------------------------------------------------------------
*/

export const getActivityLogStats = async (req, res) => {
  try {
    const [statsRows] = await pool.execute(`
      SELECT
        COUNT(*) AS total,
        COALESCE(
          SUM(DATE(created_at) = CURDATE()),
          0
        ) AS today,
        COALESCE(
          SUM(created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)),
          0
        ) AS last_7_days,
        COUNT(
          DISTINCT CASE
            WHEN DATE(created_at) = CURDATE()
            THEN user_id
            ELSE NULL
          END
        ) AS users_active_today
      FROM activity_logs
    `);

    const [actionRows] = await pool.execute(`
      SELECT
        action,
        COUNT(*) AS total
      FROM activity_logs
      WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
      GROUP BY action
      ORDER BY total DESC
      LIMIT 10
    `);

    const [recentRows] = await pool.execute(`
      SELECT
        a.id,
        a.action,
        a.entity_type,
        a.entity_id,
        a.created_at,
        u.name AS user_name
      FROM activity_logs a
      LEFT JOIN users u ON u.id = a.user_id
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT 10
    `);

    return res.json({
      success: true,
      data: {
        stats: statsRows[0],
        topActions: actionRows,
        recentActivity: recentRows
      }
    });
  } catch (error) {
    console.error('Get activity log stats error:', error);

    return sendError(res, 500, 'Unable to load activity statistics.');
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: GET ACTIVITY LOG LIST
|--------------------------------------------------------------------------
*/

export const getActivityLogs = async (req, res) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);

    const filters = buildFilters(req.query);

    if (filters.error) {
      return sendError(res, 400, filters.error);
    }

    const { whereClause, params } = filters;

    const [countRows] = await pool.execute(
      `
        SELECT COUNT(*) AS total
        FROM activity_logs a
        LEFT JOIN users u ON u.id = a.user_id
        ${whereClause}
      `,
      params
    );

    const [logs] = await pool.execute(
      `
        SELECT
          a.id,
          a.user_id,
          a.action,
          a.entity_type,
          a.entity_id,
          a.meta,
          a.ip,
          a.created_at,
          u.name AS user_name,
          u.email AS user_email,
          u.designation AS user_designation
        FROM activity_logs a
        LEFT JOIN users u ON u.id = a.user_id
        ${whereClause}
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT ? OFFSET ?
      `,
      [...params, limit, offset]
    );

    return res.json({
      success: true,
      data: {
        logs,
        pagination: {
          page,
          limit,
          total: countRows[0].total,
          totalPages: Math.ceil(countRows[0].total / limit)
        }
      }
    });
  } catch (error) {
    console.error('Get activity logs error:', error);

    return sendError(res, 500, 'Unable to load activity logs.');
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: GET SINGLE ACTIVITY LOG
|--------------------------------------------------------------------------
*/

export const getActivityLogById = async (req, res) => {
  try {
    const id = parseId(req.params.id);

    if (!id) {
      return sendError(res, 400, 'Invalid activity log ID.');
    }

    const [rows] = await pool.execute(
      `
        SELECT
          a.id,
          a.user_id,
          a.action,
          a.entity_type,
          a.entity_id,
          a.meta,
          a.ip,
          a.created_at,
          u.name AS user_name,
          u.email AS user_email,
          u.designation AS user_designation
        FROM activity_logs a
        LEFT JOIN users u ON u.id = a.user_id
        WHERE a.id = ?
        LIMIT 1
      `,
      [id]
    );

    if (!rows.length) {
      return sendError(res, 404, 'Activity log not found.');
    }

    return res.json({
      success: true,
      data: rows[0]
    });
  } catch (error) {
    console.error('Get activity log error:', error);

    return sendError(res, 500, 'Unable to load activity log.');
  }
};