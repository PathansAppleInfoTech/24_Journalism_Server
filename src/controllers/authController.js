import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createHash, randomBytes } from 'node:crypto';

import db from '../config/db.js';

const ACCESS_COOKIE = '24j_access';
const REFRESH_COOKIE = '24j_refresh';

const ACCESS_TTL_MS = 15 * 60 * 1000;

const configuredHours = Number.parseInt(
  process.env.REFRESH_TOKEN_TTL_HOURS || '8',
  10
);

const REFRESH_TTL_HOURS =
  Number.isInteger(configuredHours) &&
  configuredHours >= 1 &&
  configuredHours <= 24
    ? configuredHours
    : 8;

const REFRESH_TTL_MS =
  REFRESH_TTL_HOURS * 60 * 60 * 1000;

const REFRESH_COOKIE_PATH = '/api/auth';

const COOKIE_SAME_SITE = ['strict', 'lax', 'none'].includes(
  (process.env.COOKIE_SAME_SITE || 'lax').toLowerCase()
)
  ? (process.env.COOKIE_SAME_SITE || 'lax').toLowerCase()
  : 'lax';

const COOKIE_SECURE =
  process.env.NODE_ENV === 'production' ||
  COOKIE_SAME_SITE === 'none';

function hashToken(token) {
  return createHash('sha256')
    .update(token)
    .digest('hex');
}

function createCookieOptions(path, maxAge) {
  const options = {
    httpOnly: true,
    secure: COOKIE_SECURE,
    sameSite: COOKIE_SAME_SITE,
    path,
  };

  const domain = process.env.COOKIE_DOMAIN?.trim();

  if (domain) {
    options.domain = domain;
  }

  if (typeof maxAge === 'number') {
    options.maxAge = maxAge;
  }

  return options;
}

function setAuthCookies(res, accessToken, refreshToken, remainingMs) {
  const sessionRemaining = Math.max(0, remainingMs);

  res.cookie(
    ACCESS_COOKIE,
    accessToken,
    createCookieOptions(
      '/',
      Math.min(ACCESS_TTL_MS, sessionRemaining)
    )
  );

  res.cookie(
    REFRESH_COOKIE,
    refreshToken,
    createCookieOptions(
      REFRESH_COOKIE_PATH,
      sessionRemaining
    )
  );
}

function clearAuthCookies(res) {
  res.clearCookie(
    ACCESS_COOKIE,
    createCookieOptions('/')
  );

  res.clearCookie(
    REFRESH_COOKIE,
    createCookieOptions(REFRESH_COOKIE_PATH)
  );
}

function createAccessToken(userId, sessionId) {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET is not configured.');
  }

  return jwt.sign(
    {
      sub: String(userId),
      sid: Number(sessionId),
    },
    process.env.JWT_SECRET,
    {
      expiresIn: '15m',
      issuer: '24journalism-api',
      audience: '24journalism-admin',
    }
  );
}

function getUserAgent(req) {
  return String(req.get('user-agent') || '')
    .slice(0, 255) || null;
}

function clearAndReject(res, status, code, message) {
  clearAuthCookies(res);

  return res.status(status).json({
    success: false,
    code,
    message,
  });
}

// ============================================
// ADMIN LOGIN
// ============================================

export async function login(req, res, next) {
  let connection;

  try {
    const email = typeof req.body.email === 'string'
      ? req.body.email.trim().toLowerCase()
      : '';

    const password = req.body.password;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        code: 'MISSING_CREDENTIALS',
        message: 'Please enter your email address and password.',
      });
    }

    if (!process.env.JWT_SECRET) {
      throw new Error('JWT_SECRET is not configured.');
    }

    const [rows] = await db.query(
      `SELECT
        u.id,
        u.name,
        u.email,
        u.password_hash,
        u.designation,
        u.is_active,
        r.name AS role,
        r.label AS role_label
      FROM users u
      INNER JOIN roles r ON r.id = u.role_id
      WHERE u.email = ?
      LIMIT 1`,
      [email]
    );

    const user = rows[0];

    if (!user) {
      return res.status(401).json({
        success: false,
        code: 'ADMIN_NOT_FOUND',
        message: 'No administrator account exists with this email address.',
      });
    }

    if (!user.is_active) {
      return res.status(403).json({
        success: false,
        code: 'ADMIN_INACTIVE',
        message: 'Your administrator account is disabled. Please contact the Super Administrator.',
      });
    }

    const validPassword = await bcrypt.compare(
      password,
      user.password_hash
    );

    if (!validPassword) {
      return res.status(401).json({
        success: false,
        code: 'INCORRECT_PASSWORD',
        message: 'The password you entered is incorrect. Please try again.',
      });
    }

    // Generate an opaque refresh token.
    const refreshToken = randomBytes(48).toString('hex');
    const refreshHash = hashToken(refreshToken);

    connection = await db.getConnection();

    await connection.beginTransaction();

    // Store only the hash, never the raw refresh token.
    const [insertResult] = await connection.query(
      `INSERT INTO refresh_tokens (
        token_hash,
        expires_at,
        revoked_at,
        user_agent,
        created_at,
        user_id
      )
      VALUES (
        ?,
        DATE_ADD(NOW(), INTERVAL ${REFRESH_TTL_HOURS} HOUR),
        NULL,
        ?,
        NOW(),
        ?
      )`,
      [
        refreshHash,
        getUserAgent(req),
        user.id,
      ]
    );

    const sessionId = insertResult.insertId;

    const [sessionRows] = await connection.query(
      `SELECT
        GREATEST(
          0,
          TIMESTAMPDIFF(MICROSECOND, NOW(), expires_at) DIV 1000
        ) AS remaining_ms
      FROM refresh_tokens
      WHERE id = ?`,
      [sessionId]
    );

    await connection.query(
      `UPDATE users
       SET last_login_at = NOW(), updated_at = NOW()
       WHERE id = ?`,
      [user.id]
    );

    await connection.commit();

    const accessToken = createAccessToken(
      user.id,
      sessionId
    );

    const remainingMs = Math.min(
      REFRESH_TTL_MS,
      Number(sessionRows[0]?.remaining_ms || REFRESH_TTL_MS)
    );

    setAuthCookies(
      res,
      accessToken,
      refreshToken,
      remainingMs
    );

    return res.json({
      success: true,
      message: 'Welcome back! Login successful.',
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        designation: user.designation,
        role: user.role,
        role_label: user.role_label,
      },
    });

  } catch (error) {
    if (connection) {
      await connection.rollback();
    }

    next(error);

  } finally {
    if (connection) {
      connection.release();
    }
  }
}

// ============================================
// REFRESH ACCESS AND REFRESH TOKENS
// ============================================

export async function refresh(req, res, next) {
  const rawRefreshToken = req.cookies?.[REFRESH_COOKIE];

  if (!rawRefreshToken) {
    return clearAndReject(
      res,
      401,
      'REFRESH_TOKEN_MISSING',
      'Your session has expired. Please sign in again.'
    );
  }

  let connection;

  try {
    const tokenHash = hashToken(rawRefreshToken);

    connection = await db.getConnection();

    await connection.beginTransaction();

    const [rows] = await connection.query(
      `SELECT
        rt.id AS session_id,
        rt.user_id,
        rt.revoked_at,

        GREATEST(
          0,
          TIMESTAMPDIFF(MICROSECOND, NOW(), rt.expires_at) DIV 1000
        ) AS remaining_ms,

        u.is_active,
        u.name,
        u.email,
        u.designation,

        r.name AS role,
        r.label AS role_label

      FROM refresh_tokens rt

      INNER JOIN users u ON u.id = rt.user_id
      INNER JOIN roles r ON r.id = u.role_id

      WHERE rt.token_hash = ?

      LIMIT 1
      FOR UPDATE`,
      [tokenHash]
    );

    const session = rows[0];

    if (!session) {
      await connection.rollback();

      return clearAndReject(
        res,
        401,
        'INVALID_REFRESH_TOKEN',
        'Your session is invalid. Please sign in again.'
      );
    }

    if (session.revoked_at) {
      await connection.rollback();

      return clearAndReject(
        res,
        401,
        'REFRESH_TOKEN_REVOKED',
        'Your session is no longer valid. Please sign in again.'
      );
    }

    const remainingMs = Number(session.remaining_ms);

    if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
      await connection.query(
        `UPDATE refresh_tokens
         SET revoked_at = NOW()
         WHERE id = ? AND revoked_at IS NULL`,
        [session.session_id]
      );

      await connection.commit();

      return clearAndReject(
        res,
        401,
        'SESSION_EXPIRED',
        'Your eight-hour session has expired. Please sign in again.'
      );
    }

    if (!session.is_active) {
      await connection.query(
        `UPDATE refresh_tokens
         SET revoked_at = NOW()
         WHERE id = ? AND revoked_at IS NULL`,
        [session.session_id]
      );

      await connection.commit();

      return clearAndReject(
        res,
        403,
        'ADMIN_INACTIVE',
        'Your administrator account is disabled.'
      );
    }

    // Rotate the refresh token.
    const newRefreshToken = randomBytes(48).toString('hex');
    const newRefreshHash = hashToken(newRefreshToken);

    await connection.query(
      `UPDATE refresh_tokens
       SET revoked_at = NOW()
       WHERE id = ? AND revoked_at IS NULL`,
      [session.session_id]
    );

    // Preserve the original eight-hour absolute expiry.
    const [insertResult] = await connection.query(
      `INSERT INTO refresh_tokens (
        token_hash,
        expires_at,
        revoked_at,
        user_agent,
        created_at,
        user_id
      )
      SELECT
        ?,
        expires_at,
        NULL,
        ?,
        NOW(),
        user_id
      FROM refresh_tokens
      WHERE id = ?`,
      [
        newRefreshHash,
        getUserAgent(req),
        session.session_id,
      ]
    );

    const newSessionId = insertResult.insertId;

    const [newSessionRows] = await connection.query(
      `SELECT
        GREATEST(
          0,
          TIMESTAMPDIFF(MICROSECOND, NOW(), expires_at) DIV 1000
        ) AS remaining_ms
      FROM refresh_tokens
      WHERE id = ?`,
      [newSessionId]
    );

    await connection.commit();

    const newRemainingMs = Math.min(
      remainingMs,
      Number(newSessionRows[0]?.remaining_ms || remainingMs)
    );

    const accessToken = createAccessToken(
      session.user_id,
      newSessionId
    );

    setAuthCookies(
      res,
      accessToken,
      newRefreshToken,
      newRemainingMs
    );

    return res.json({
      success: true,
      message: 'Session refreshed successfully.',
      user: {
        id: session.user_id,
        name: session.name,
        email: session.email,
        designation: session.designation,
        role: session.role,
        role_label: session.role_label,
      },
    });

  } catch (error) {
    if (connection) {
      await connection.rollback();
    }

    next(error);

  } finally {
    if (connection) {
      connection.release();
    }
  }
}

// ============================================
// ADMIN LOGOUT
// ============================================

export async function logout(req, res, next) {
  try {
    const refreshToken = req.cookies?.[REFRESH_COOKIE];
    const accessToken = req.cookies?.[ACCESS_COOKIE];

    if (refreshToken) {
      const tokenHash = hashToken(refreshToken);

      await db.query(
        `UPDATE refresh_tokens
         SET revoked_at = NOW()
         WHERE token_hash = ?
           AND revoked_at IS NULL`,
        [tokenHash]
      );

    } else if (accessToken) {
      // Fallback when the refresh cookie is unavailable.
      try {
        const decoded = jwt.verify(
          accessToken,
          process.env.JWT_SECRET,
          {
            issuer: '24journalism-api',
            audience: '24journalism-admin',
          }
        );

        if (decoded.sid) {
          await db.query(
            `UPDATE refresh_tokens
             SET revoked_at = NOW()
             WHERE id = ?
               AND revoked_at IS NULL`,
            [decoded.sid]
          );
        }
      } catch {
        // An invalid access cookie should still be cleared.
      }
    }

    clearAuthCookies(res);

    return res.json({
      success: true,
      message: 'Logged out successfully.',
    });

  } catch (error) {
    clearAuthCookies(res);
    next(error);
  }
}

// ============================================
// CURRENT ADMINISTRATOR
// ============================================

export function getMe(req, res) {
  return res.json({
    success: true,
    user: req.user,
  });
}