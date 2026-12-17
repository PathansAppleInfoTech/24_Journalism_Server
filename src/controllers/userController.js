import bcrypt from 'bcryptjs';
import db from '../config/db.js';
import { logActivity } from '../services/activityService.js';

const asyncHandler = (fn) => (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch(next);

const validId = (value) => {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function findUser(id) {
    const [rows] = await db.query(
        `SELECT
      u.id,
      u.name,
      u.email,
      u.designation,
      u.bio,
      u.is_active,
      u.last_login_at,
      u.created_at,
      u.updated_at,
      u.role_id,
      u.avatar_media_id,
      r.name AS role,
      r.label AS role_label,
      m.url AS avatar_url,
      m.thumb_url AS avatar_thumb_url

    FROM users u

    INNER JOIN roles r ON r.id = u.role_id

    LEFT JOIN media m ON m.id = u.avatar_media_id

    WHERE u.id = ?
    LIMIT 1`,
        [id]
    );

    return rows[0] || null;
}

async function getTargetUser(id) {
    const [rows] = await db.query(
        `SELECT
      u.id,
      u.role_id,
      u.is_active,
      r.name AS role

    FROM users u

    INNER JOIN roles r ON r.id = u.role_id

    WHERE u.id = ?
    LIMIT 1`,
        [id]
    );

    return rows[0] || null;
}

function canManageTarget(actor, target) {
    if (actor.role === 'super_admin') return true;

    // Admins can manage reporters and editors only.
    return (
        actor.role === 'admin' &&
        ['reporter', 'editor'].includes(target.role)
    );
}

// ============================================
// GET USERS — SEARCH + PAGINATION
// ============================================

export const getUsers = asyncHandler(async (req, res) => {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);

    const limit = Math.min(
        100,
        Math.max(1, Number.parseInt(req.query.limit, 10) || 20)
    );

    const search = String(req.query.search || '').trim();
    const role = String(req.query.role || '').trim();
    const status = String(req.query.status || 'all').trim();

    if (!['all', 'active', 'inactive'].includes(status)) {
        return res.status(400).json({
            success: false,
            message: 'Invalid user status filter.',
        });
    }

    const conditions = [];
    const params = [];

    if (search) {
        conditions.push(
            `(u.name LIKE ? OR u.email LIKE ? OR u.designation LIKE ?)`
        );

        const term = `%${search}%`;
        params.push(term, term, term);
    }

    if (role) {
        conditions.push('r.name = ?');
        params.push(role);
    }

    if (status === 'active') {
        conditions.push('u.is_active = 1');
    } else if (status === 'inactive') {
        conditions.push('u.is_active = 0');
    }

    const where = conditions.length
        ? `WHERE ${conditions.join(' AND ')}`
        : '';

    const [countRows] = await db.query(
        `SELECT COUNT(*) AS total
     FROM users u
     INNER JOIN roles r ON r.id = u.role_id
     ${where}`,
        params
    );

    const total = Number(countRows[0]?.total || 0);
    const offset = (page - 1) * limit;

    const [rows] = await db.query(
        `SELECT
      u.id,
      u.name,
      u.email,
      u.designation,
      u.bio,
      u.is_active,
      u.last_login_at,
      u.created_at,
      u.updated_at,
      u.role_id,
      u.avatar_media_id,

      r.name AS role,
      r.label AS role_label,

      m.url AS avatar_url,
      m.thumb_url AS avatar_thumb_url

    FROM users u

    INNER JOIN roles r ON r.id = u.role_id

    LEFT JOIN media m ON m.id = u.avatar_media_id

    ${where}

    ORDER BY u.created_at DESC, u.id DESC

    LIMIT ? OFFSET ?`,
        [...params, limit, offset]
    );

    res.json({
        success: true,
        users: rows.map((user) => ({
            ...user,
            is_active: Boolean(user.is_active),
        })),
        pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
            hasNextPage: page * limit < total,
            hasPreviousPage: page > 1,
        },
    });
});

// ============================================
// GET SINGLE USER
// ============================================

export const getUser = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid user ID.',
        });
    }

    const user = await findUser(id);

    if (!user) {
        return res.status(404).json({
            success: false,
            message: 'User not found.',
        });
    }

    if (!canManageTarget(req.user, user)) {
        return res.status(403).json({
            success: false,
            message: 'You cannot access this user.',
        });
    }

    res.json({
        success: true,
        user: {
            ...user,
            is_active: Boolean(user.is_active),
        },
    });
});

// ============================================
// CREATE USER
// ============================================

export const createUser = asyncHandler(async (req, res) => {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = req.body.password;

    const designation = String(req.body.designation || '').trim();
    const bio = String(req.body.bio || '').trim();

    const role = String(req.body.role || 'reporter').trim();

    if (!name || !email || !password) {
        return res.status(400).json({
            success: false,
            message: 'Name, email and password are required.',
        });
    }

    if (name.length > 120 || email.length > 190) {
        return res.status(400).json({
            success: false,
            message: 'Name or email is too long.',
        });
    }

    if (!emailPattern.test(email)) {
        return res.status(400).json({
            success: false,
            message: 'Enter a valid email address.',
        });
    }

    if (typeof password !== 'string' || password.length < 12) {
        return res.status(400).json({
            success: false,
            message: 'Password must contain at least 12 characters.',
        });
    }

    if (designation.length > 120) {
        return res.status(400).json({
            success: false,
            message: 'Designation is too long.',
        });
    }

    // Admins may create editors and reporters.
    // Only Super Admins may create administrators.
    if (
        req.user.role === 'admin' &&
        !['reporter', 'editor'].includes(role)
    ) {
        return res.status(403).json({
            success: false,
            message: 'Administrators cannot create this role.',
        });
    }

    const [roleRows] = await db.query(
        'SELECT id FROM roles WHERE name = ? LIMIT 1',
        [role]
    );

    if (!roleRows.length) {
        return res.status(400).json({
            success: false,
            message: 'Selected role does not exist.',
        });
    }

    const [existing] = await db.query(
        'SELECT id FROM users WHERE email = ? LIMIT 1',
        [email]
    );

    if (existing.length) {
        return res.status(409).json({
            success: false,
            message: 'An account with this email already exists.',
        });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const [result] = await db.query(
        `INSERT INTO users (
      name,
      email,
      password_hash,
      designation,
      bio,
      is_active,
      role_id,
      created_at,
      updated_at
    )
    VALUES (?, ?, ?, ?, ?, 1, ?, NOW(), NOW())`,
        [
            name,
            email,
            passwordHash,
            designation || null,
            bio || null,
            roleRows[0].id,
        ]
    );

    await logActivity({
        userId: req.user.id,
        action: 'user.created',
        entityType: 'user',
        entityId: result.insertId,
        meta: { email, role },
        ip: req.ip,
    });

    const user = await findUser(result.insertId);

    res.status(201).json({
        success: true,
        message: 'User created successfully.',
        user: {
            ...user,
            is_active: Boolean(user.is_active),
        },
    });
});

// ============================================
// UPDATE USER PROFILE
// ============================================

export const updateUser = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid user ID.',
        });
    }

    const target = await findUser(id);

    if (!target) {
        return res.status(404).json({
            success: false,
            message: 'User not found.',
        });
    }

    if (!canManageTarget(req.user, target)) {
        return res.status(403).json({
            success: false,
            message: 'You cannot modify this user.',
        });
    }

    const updates = [];
    const values = [];

    if (Object.hasOwn(req.body, 'name')) {
        const name = String(req.body.name || '').trim();

        if (!name || name.length > 120) {
            return res.status(400).json({
                success: false,
                message: 'Name is required and must not exceed 120 characters.',
            });
        }

        updates.push('name = ?');
        values.push(name);
    }

    if (Object.hasOwn(req.body, 'email')) {
        const email = String(req.body.email || '').trim().toLowerCase();

        if (!emailPattern.test(email) || email.length > 190) {
            return res.status(400).json({
                success: false,
                message: 'Enter a valid email address.',
            });
        }

        updates.push('email = ?');
        values.push(email);
    }

    if (Object.hasOwn(req.body, 'designation')) {
        const designation = String(req.body.designation || '').trim();

        if (designation.length > 120) {
            return res.status(400).json({
                success: false,
                message: 'Designation must not exceed 120 characters.',
            });
        }

        updates.push('designation = ?');
        values.push(designation || null);
    }

    if (Object.hasOwn(req.body, 'bio')) {
        updates.push('bio = ?');
        values.push(
            req.body.bio === null ? null : String(req.body.bio).trim()
        );
    }

    if (Object.hasOwn(req.body, 'avatar_media_id')) {
        const avatarId = req.body.avatar_media_id;

        if (avatarId !== null) {
            const mediaId = validId(avatarId);

            if (!mediaId) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid avatar media ID.',
                });
            }

            const [mediaRows] = await db.query(
                `SELECT id FROM media
         WHERE id = ? AND type = 'image'
         LIMIT 1`,
                [mediaId]
            );

            if (!mediaRows.length) {
                return res.status(400).json({
                    success: false,
                    message: 'Selected avatar image does not exist.',
                });
            }

            updates.push('avatar_media_id = ?');
            values.push(mediaId);
        } else {
            updates.push('avatar_media_id = NULL');
        }
    }

    if (!updates.length) {
        return res.status(400).json({
            success: false,
            message: 'No valid profile fields were provided.',
        });
    }

    updates.push('updated_at = NOW()');

    await db.query(
        `UPDATE users
     SET ${updates.join(', ')}
     WHERE id = ?`,
        [...values, id]
    );

    await logActivity({
        userId: req.user.id,
        action: 'user.updated',
        entityType: 'user',
        entityId: id,
        meta: { fields: Object.keys(req.body) },
        ip: req.ip,
    });

    const user = await findUser(id);

    res.json({
        success: true,
        message: 'User profile updated successfully.',
        user: {
            ...user,
            is_active: Boolean(user.is_active),
        },
    });
});

// ============================================
// CHANGE USER ROLE — SUPER ADMIN ONLY
// ============================================

export const updateUserRole = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);
    const role = String(req.body.role || '').trim();

    if (!id || !role) {
        return res.status(400).json({
            success: false,
            message: 'Valid user ID and role are required.',
        });
    }

    if (Number(req.user.id) === id) {
        return res.status(400).json({
            success: false,
            message: 'You cannot change your own role.',
        });
    }

    const target = await getTargetUser(id);

    if (!target) {
        return res.status(404).json({
            success: false,
            message: 'User not found.',
        });
    }

    const [roles] = await db.query(
        'SELECT id, name, label FROM roles WHERE name = ? LIMIT 1',
        [role]
    );

    if (!roles.length) {
        return res.status(400).json({
            success: false,
            message: 'Selected role does not exist.',
        });
    }

    await db.query(
        `UPDATE users
     SET role_id = ?, updated_at = NOW()
     WHERE id = ?`,
        [roles[0].id, id]
    );

    await logActivity({
        userId: req.user.id,
        action: 'user.role_changed',
        entityType: 'user',
        entityId: id,
        meta: {
            previousRole: target.role,
            newRole: role,
        },
        ip: req.ip,
    });

    res.json({
        success: true,
        message: 'User role updated successfully.',
        role: roles[0],
    });
});

// ============================================
// ACTIVATE / DEACTIVATE USER
// ============================================

export const updateUserStatus = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);
    const isActive = req.body.is_active;

    if (
        !id ||
        ![true, false, 1, 0].includes(isActive)
    ) {
        return res.status(400).json({
            success: false,
            message: 'Valid user ID and is_active value are required.',
        });
    }

    const active = Boolean(isActive);

    if (Number(req.user.id) === id && !active) {
        return res.status(400).json({
            success: false,
            message: 'You cannot deactivate your own account.',
        });
    }

    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        const [targets] = await connection.query(
            `SELECT
        u.id,
        u.is_active,
        r.name AS role
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       WHERE u.id = ?
       FOR UPDATE`,
            [id]
        );

        const target = targets[0];

        if (!target) {
            await connection.rollback();

            return res.status(404).json({
                success: false,
                message: 'User not found.',
            });
        }

        if (!canManageTarget(req.user, target)) {
            await connection.rollback();

            return res.status(403).json({
                success: false,
                message: 'You cannot change this account status.',
            });
        }

        if (!active && target.role === 'super_admin') {
            const [admins] = await connection.query(
                `SELECT u.id
         FROM users u
         INNER JOIN roles r ON r.id = u.role_id
         WHERE r.name = 'super_admin'
           AND u.is_active = 1
         FOR UPDATE`
            );

            if (admins.length <= 1) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message: 'The last active Super Administrator cannot be deactivated.',
                });
            }
        }

        await connection.query(
            `UPDATE users
       SET is_active = ?, updated_at = NOW()
       WHERE id = ?`,
            [active ? 1 : 0, id]
        );

        await connection.commit();

    } catch (error) {
        await connection.rollback();
        throw error;

    } finally {
        connection.release();
    }

    await logActivity({
        userId: req.user.id,
        action: active ? 'user.activated' : 'user.deactivated',
        entityType: 'user',
        entityId: id,
        meta: { is_active: active },
        ip: req.ip,
    });

    res.json({
        success: true,
        message: active
            ? 'User account activated successfully.'
            : 'User account deactivated successfully.',
    });
});

// ============================================
// RESET USER PASSWORD — SUPER ADMIN ONLY
// ============================================

export const resetUserPassword = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);
    const password = req.body.password;

    if (!id || typeof password !== 'string' || password.length < 12) {
        return res.status(400).json({
            success: false,
            message: 'A valid user ID and password of at least 12 characters are required.',
        });
    }

    const target = await getTargetUser(id);

    if (!target) {
        return res.status(404).json({
            success: false,
            message: 'User not found.',
        });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    await db.query(
        `UPDATE users
     SET password_hash = ?, updated_at = NOW()
     WHERE id = ?`,
        [passwordHash, id]
    );

    // Revoke all existing sessions for this user.
    await db.query(
        `UPDATE refresh_tokens
     SET revoked_at = NOW()
     WHERE user_id = ? AND revoked_at IS NULL`,
        [id]
    );

    await logActivity({
        userId: req.user.id,
        action: 'user.password_reset',
        entityType: 'user',
        entityId: id,
        meta: {},
        ip: req.ip,
    });

    res.json({
        success: true,
        message: 'Password reset successfully. Existing sessions have been revoked.',
    });
});

// ============================================
// GET ROLES
// ============================================

export const getRoles = asyncHandler(async (req, res) => {
    const [rows] = await db.query(
        `SELECT
      r.id,
      r.name,
      r.label,
      COUNT(u.id) AS user_count

    FROM roles r

    LEFT JOIN users u ON u.role_id = r.id

    GROUP BY r.id, r.name, r.label

    ORDER BY r.id ASC`
    );

    res.json({
        success: true,
        roles: rows,
    });
});

// ============================================
// GET PERMISSION DEFINITIONS
// ============================================

export const getPermissions = asyncHandler(async (req, res) => {
    const [rows] = await db.query(
        `SELECT
      p.id,
      p.\`key\`,
      p.label

    FROM permissions p

    ORDER BY p.\`key\` ASC`
    );

    res.json({
        success: true,
        permissions: rows,
    });
});

// ============================================
// GET USER PERMISSIONS
// ============================================

export const getUserPermissions = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid user ID.',
        });
    }

    const target = await getTargetUser(id);

    if (!target) {
        return res.status(404).json({
            success: false,
            message: 'User not found.',
        });
    }

    const [rows] = await db.query(
        `SELECT
      p.id,
      p.\`key\`,
      p.label,

      CASE
        WHEN rp.permission_id IS NULL THEN 0
        ELSE 1
      END AS role_granted,

      up.granted AS user_override,

      CASE
        WHEN up.id IS NOT NULL THEN up.granted
        WHEN rp.permission_id IS NOT NULL THEN 1
        ELSE 0
      END AS effective_granted

    FROM permissions p

    LEFT JOIN role_permissions rp
      ON rp.permission_id = p.id
      AND rp.role_id = ?

    LEFT JOIN (
      SELECT
        permission_id,
        MAX(id) AS id
      FROM user_permissions
      WHERE user_id = ?
      GROUP BY permission_id
    ) latest
      ON latest.permission_id = p.id

    LEFT JOIN user_permissions up
      ON up.id = latest.id

    ORDER BY p.\`key\` ASC`,
        [target.role_id, id]
    );

    res.json({
        success: true,
        userId: id,
        role: target.role,
        permissions: rows.map((permission) => ({
            ...permission,
            role_granted: Boolean(permission.role_granted),
            user_override: permission.user_override === null
                ? null
                : Boolean(permission.user_override),
            effective_granted: Boolean(permission.effective_granted),
        })),
    });
});

// ============================================
// UPDATE INDIVIDUAL USER PERMISSIONS
// SUPER ADMIN ONLY
// ============================================

export const updateUserPermissions = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);
    const permissions = req.body.permissions;

    if (!id || !Array.isArray(permissions)) {
        return res.status(400).json({
            success: false,
            message: 'A valid user ID and permissions array are required.',
        });
    }

    const target = await getTargetUser(id);

    if (!target) {
        return res.status(404).json({
            success: false,
            message: 'User not found.',
        });
    }

    if (Number(req.user.id) === id) {
        return res.status(400).json({
            success: false,
            message: 'You cannot change your own permissions.',
        });
    }

    const normalized = [];
    const seen = new Set();

    for (const item of permissions) {
        if (
            !item ||
            typeof item.key !== 'string' ||
            typeof item.granted !== 'boolean'
        ) {
            return res.status(400).json({
                success: false,
                message: 'Each permission must contain a key and boolean granted value.',
            });
        }

        const key = item.key.trim();

        if (!key || seen.has(key)) {
            return res.status(400).json({
                success: false,
                message: 'Permission keys must be valid and unique.',
            });
        }

        seen.add(key);
        normalized.push({
            key,
            granted: item.granted,
        });
    }

    const keys = normalized.map((item) => item.key);

    let permissionRows = [];

    if (keys.length) {
        const placeholders = keys.map(() => '?').join(',');

        const [rows] = await db.query(
            `SELECT id, \`key\`
       FROM permissions
       WHERE \`key\` IN (${placeholders})`,
            keys
        );

        permissionRows = rows;

        if (permissionRows.length !== keys.length) {
            return res.status(400).json({
                success: false,
                message: 'One or more selected permissions do not exist.',
            });
        }
    }

    const permissionIdByKey = new Map(
        permissionRows.map((item) => [item.key, item.id])
    );

    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        await connection.query(
            'DELETE FROM user_permissions WHERE user_id = ?',
            [id]
        );

        for (const item of normalized) {
            await connection.query(
                `INSERT INTO user_permissions (
          user_id,
          permission_id,
          granted
        )
        VALUES (?, ?, ?)`,
                [
                    id,
                    permissionIdByKey.get(item.key),
                    item.granted ? 1 : 0,
                ]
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
        action: 'user.permissions_updated',
        entityType: 'user',
        entityId: id,
        meta: {
            permissionCount: normalized.length,
        },
        ip: req.ip,
    });

    res.json({
        success: true,
        message: 'User permissions updated successfully.',
        updatedCount: normalized.length,
    });
});

// ============================================
// GET ROLE PERMISSIONS
// ============================================

export const getRolePermissions = asyncHandler(async (req, res) => {
    const roleId = validId(req.params.id);

    if (!roleId) {
        return res.status(400).json({
            success: false,
            message: 'Invalid role ID.',
        });
    }

    const [roleRows] = await db.query(
        'SELECT id, name, label FROM roles WHERE id = ? LIMIT 1',
        [roleId]
    );

    const role = roleRows[0];

    if (!role) {
        return res.status(404).json({
            success: false,
            message: 'Role not found.',
        });
    }

    const [permissionRows] = await db.query(
        `SELECT
      p.id,
      p.\`key\`,
      p.label,

      CASE
        WHEN rp.permission_id IS NULL THEN 0
        ELSE 1
      END AS granted

    FROM permissions p

    LEFT JOIN role_permissions rp
      ON rp.permission_id = p.id
      AND rp.role_id = ?

    ORDER BY p.\`key\` ASC`,
        [roleId]
    );

    res.json({
        success: true,
        role,
        permissions: permissionRows.map((permission) => ({
            ...permission,
            granted: Boolean(permission.granted),
        })),
    });
});

// ============================================
// UPDATE ROLE PERMISSIONS
// SUPER ADMIN ONLY
// ============================================

export const updateRolePermissions = asyncHandler(async (req, res) => {
    const roleId = validId(req.params.id);
    const permissionKeys = req.body.permissions;

    if (!roleId || !Array.isArray(permissionKeys)) {
        return res.status(400).json({
            success: false,
            message: 'Valid role ID and permissions array are required.',
        });
    }

    const [roleRows] = await db.query(
        'SELECT id, name, label FROM roles WHERE id = ? LIMIT 1',
        [roleId]
    );

    const role = roleRows[0];

    if (!role) {
        return res.status(404).json({
            success: false,
            message: 'Role not found.',
        });
    }

    // Super Admin has an unconditional permission bypass.
    // Its role matrix is therefore not editable.
    if (role.name === 'super_admin') {
        return res.status(400).json({
            success: false,
            message: 'Super Administrator permissions cannot be modified.',
        });
    }

    if (
        permissionKeys.some(
            (key) => typeof key !== 'string' || !key.trim()
        )
    ) {
        return res.status(400).json({
            success: false,
            message: 'All permission entries must be valid permission keys.',
        });
    }

    const keys = [...new Set(
        permissionKeys.map((key) => key.trim())
    )];

    let permissionRows = [];

    if (keys.length) {
        const placeholders = keys.map(() => '?').join(', ');

        const [rows] = await db.query(
            `SELECT id, \`key\`
       FROM permissions
       WHERE \`key\` IN (${placeholders})`,
            keys
        );

        permissionRows = rows;

        if (permissionRows.length !== keys.length) {
            return res.status(400).json({
                success: false,
                message: 'One or more permission keys do not exist.',
            });
        }
    }

    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        // Replace the selected role's complete permission matrix.
        await connection.query(
            'DELETE FROM role_permissions WHERE role_id = ?',
            [roleId]
        );

        for (const permission of permissionRows) {
            await connection.query(
                `INSERT INTO role_permissions
         (role_id, permission_id)
         VALUES (?, ?)`,
                [roleId, permission.id]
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
        action: 'role.permissions_updated',
        entityType: 'role',
        entityId: roleId,
        meta: {
            role: role.name,
            permissionCount: permissionRows.length,
        },
        ip: req.ip,
    });

    res.json({
        success: true,
        message: 'Role permissions updated successfully.',
        role,
        updatedCount: permissionRows.length,
    });
});