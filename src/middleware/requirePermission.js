import db from '../config/db.js';

export function requirePermission(permissionKey) {
  return async (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        code: 'AUTH_REQUIRED',
        message: 'Authentication required.',
      });
    }

    // Super Admin bypasses the permission matrix.
    if (req.user.role === 'super_admin') {
      return next();
    }

    try {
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
          SELECT
            permission_id,
            MAX(id) AS latest_id
          FROM user_permissions
          WHERE user_id = ?
          GROUP BY permission_id
        ) latest
          ON latest.permission_id = p.id

        LEFT JOIN user_permissions up
          ON up.id = latest.latest_id

        WHERE p.\`key\` = ?
        LIMIT 1`,
        [
          req.user.role_id,
          req.user.id,
          permissionKey,
        ]
      );

      if (!rows.length || !Boolean(rows[0].allowed)) {
        return res.status(403).json({
          success: false,
          code: 'PERMISSION_DENIED',
          message: 'You do not have permission to perform this action.',
          requiredPermission: permissionKey,
        });
      }

      next();

    } catch (error) {
      next(error);
    }
  };
}