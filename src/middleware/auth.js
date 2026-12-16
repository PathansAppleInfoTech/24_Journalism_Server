import jwt from 'jsonwebtoken';
import db from '../config/db.js';

const ACCESS_COOKIE = '24j_access';

export async function authenticate(req, res, next) {
  const accessToken = req.cookies?.[ACCESS_COOKIE];

  if (!accessToken) {
    return res.status(401).json({
      success: false,
      code: 'AUTH_REQUIRED',
      message: 'Authentication required.',
    });
  }

  let decoded;

  try {
    decoded = jwt.verify(
      accessToken,
      process.env.JWT_SECRET,
      {
        issuer: '24journalism-api',
        audience: '24journalism-admin',
      }
    );

    if (!decoded.sub || !decoded.sid) {
      throw new Error('Invalid authentication claims.');
    }

  } catch {
    return res.status(401).json({
      success: false,
      code: 'ACCESS_TOKEN_EXPIRED',
      message: 'Your access session has expired.',
    });
  }

  try {
    const [rows] = await db.query(
      `SELECT
        u.id,
        u.name,
        u.email,
        u.designation,
        r.name AS role,
        r.label AS role_label

      FROM users u

      INNER JOIN roles r
        ON r.id = u.role_id

      INNER JOIN refresh_tokens rt
        ON rt.user_id = u.id

      WHERE
        u.id = ?
        AND rt.id = ?
        AND u.is_active = TRUE
        AND rt.revoked_at IS NULL
        AND rt.expires_at > NOW()

      LIMIT 1`,
      [
        decoded.sub,
        decoded.sid,
      ]
    );

    if (!rows.length) {
      return res.status(401).json({
        success: false,
        code: 'SESSION_EXPIRED',
        message: 'Your administrator session is no longer valid.',
      });
    }

    req.user = rows[0];

    next();

  } catch (error) {
    next(error);
  }
}

export function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        code: 'PERMISSION_DENIED',
        message: 'You do not have permission to perform this action.',
      });
    }

    next();
  };
}