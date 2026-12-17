import pool from '../config/db.js';
import { logActivity } from '../services/activityService.js';

const PUBLIC_GROUPS = [
  'general',
  'branding',
  'contact',
  'social',
  'seo',
  'homepage',
  'footer'
];

const PRIVATE_KEY_PATTERN =
  /(password|secret|token|api[_-]?key|private|credential|smtp|access[_-]?key)/i;

const cleanText = (value) => {
  return typeof value === 'string'
    ? value.replace(/\0/g, '').trim()
    : '';
};

const normalizeKey = (value) => {
  const key = cleanText(value).toLowerCase();

  if (!/^[a-z][a-z0-9_.-]{0,79}$/.test(key)) {
    return null;
  }

  return key;
};

const normalizeGroup = (value) => {
  const group = cleanText(value || 'general').toLowerCase();

  if (!/^[a-z][a-z0-9_-]{0,39}$/.test(group)) {
    return null;
  }

  return group;
};

const encodeSettingValue = (value) => {
  if (value === undefined) {
    throw new Error('Setting value is required.');
  }

  const encoded = JSON.stringify(value);

  if (encoded === undefined) {
    throw new Error('Invalid setting value.');
  }

  return encoded;
};

const sendError = (res, status, message) => {
  return res.status(status).json({
    success: false,
    message
  });
};

const groupSettings = (rows) => {
  const groups = {};

  for (const row of rows) {
    const group = row.group || 'general';

    if (!groups[group]) {
      groups[group] = {};
    }

    groups[group][row.key] = row.value;
  }

  return groups;
};

/*
|--------------------------------------------------------------------------
| ADMIN: GET ALL SETTINGS
|--------------------------------------------------------------------------
*/

export const getAdminSettings = async (req, res) => {
  try {
    const [rows] = await pool.execute(`
      SELECT
        \`key\`,
        \`value\`,
        \`group\`,
        updated_at
      FROM site_settings
      ORDER BY \`group\` ASC, \`key\` ASC
    `);

    return res.json({
      success: true,
      data: {
        settings: rows,
        groups: groupSettings(rows)
      }
    });
  } catch (error) {
    console.error('Get site settings error:', error);

    return sendError(res, 500, 'Unable to load site settings.');
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: GET SETTINGS BY GROUP
|--------------------------------------------------------------------------
*/

export const getAdminSettingsByGroup = async (req, res) => {
  try {
    const group = normalizeGroup(req.params.group);

    if (!group) {
      return sendError(res, 400, 'Invalid settings group.');
    }

    const [rows] = await pool.execute(
      `
        SELECT
          \`key\`,
          \`value\`,
          \`group\`,
          updated_at
        FROM site_settings
        WHERE \`group\` = ?
        ORDER BY \`key\` ASC
      `,
      [group]
    );

    return res.json({
      success: true,
      data: {
        group,
        settings: rows,
        values: groupSettings(rows)[group] || {}
      }
    });
  } catch (error) {
    console.error('Get settings group error:', error);

    return sendError(res, 500, 'Unable to load settings group.');
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: CREATE OR UPDATE ONE SETTING
|--------------------------------------------------------------------------
*/

export const updateSiteSetting = async (req, res) => {
  try {
    const key = normalizeKey(req.params.key);

    if (!key) {
      return sendError(res, 400, 'Invalid setting key.');
    }

    if (
      !req.body ||
      !Object.prototype.hasOwnProperty.call(req.body, 'value')
    ) {
      return sendError(res, 400, 'Setting value is required.');
    }

    let group;

    if (Object.prototype.hasOwnProperty.call(req.body, 'group')) {
      group = normalizeGroup(req.body.group);
    } else {
      const [existing] = await pool.execute(
        'SELECT `group` FROM site_settings WHERE `key` = ? LIMIT 1',
        [key]
      );

      group = existing.length
        ? normalizeGroup(existing[0].group)
        : 'general';
    }

    if (!group) {
      return sendError(res, 400, 'Invalid settings group.');
    }

    let encodedValue;

    try {
      encodedValue = encodeSettingValue(req.body.value);
    } catch (error) {
      return sendError(res, 400, error.message);
    }

    await pool.execute(
      `
        INSERT INTO site_settings (
          \`key\`,
          \`value\`,
          \`group\`,
          updated_at
        )
        VALUES (?, ?, ?, NOW())
        ON DUPLICATE KEY UPDATE
          \`value\` = VALUES(\`value\`),
          \`group\` = VALUES(\`group\`),
          updated_at = NOW()
      `,
      [key, encodedValue, group]
    );

    await logActivity({
      userId: req.user.id,
      action: 'site_setting.updated',
      entityType: 'site_setting',
      entityId: null,
      meta: {
        key,
        group
      },
      ip: req.ip
    });

    return res.json({
      success: true,
      message: 'Setting saved successfully.',
      data: {
        key,
        group,
        value: req.body.value
      }
    });
  } catch (error) {
    console.error('Update site setting error:', error);

    return sendError(res, 500, 'Unable to save site setting.');
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: BULK CREATE OR UPDATE SETTINGS
|--------------------------------------------------------------------------
*/

export const bulkUpdateSiteSettings = async (req, res) => {
  let connection;

  try {
    const settings = req.body?.settings;

    if (!Array.isArray(settings) || settings.length === 0) {
      return sendError(res, 400, 'Provide at least one setting.');
    }

    if (settings.length > 100) {
      return sendError(res, 400, 'Maximum 100 settings per request.');
    }

    const normalizedSettings = [];
    const seenKeys = new Set();

    for (const item of settings) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return sendError(res, 400, 'Each setting must be an object.');
      }

      const key = normalizeKey(item.key);
      const group = normalizeGroup(item.group);

      if (!key) {
        return sendError(res, 400, 'One or more setting keys are invalid.');
      }

      if (!group) {
        return sendError(res, 400, `Invalid group for setting: ${key}`);
      }

      if (!Object.prototype.hasOwnProperty.call(item, 'value')) {
        return sendError(res, 400, `Missing value for setting: ${key}`);
      }

      if (seenKeys.has(key)) {
        return sendError(res, 400, `Duplicate setting key: ${key}`);
      }

      seenKeys.add(key);

      let encodedValue;

      try {
        encodedValue = encodeSettingValue(item.value);
      } catch (error) {
        return sendError(
          res,
          400,
          `Invalid value for setting: ${key}`
        );
      }

      normalizedSettings.push({
        key,
        group,
        value: encodedValue
      });
    }

    connection = await pool.getConnection();

    await connection.beginTransaction();

    for (const setting of normalizedSettings) {
      await connection.execute(
        `
          INSERT INTO site_settings (
            \`key\`,
            \`value\`,
            \`group\`,
            updated_at
          )
          VALUES (?, ?, ?, NOW())
          ON DUPLICATE KEY UPDATE
            \`value\` = VALUES(\`value\`),
            \`group\` = VALUES(\`group\`),
            updated_at = NOW()
        `,
        [
          setting.key,
          setting.value,
          setting.group
        ]
      );
    }

    await connection.commit();

    await logActivity({
      userId: req.user.id,
      action: 'site_settings.bulk_updated',
      entityType: 'site_setting',
      entityId: null,
      meta: {
        keys: normalizedSettings.map((item) => item.key),
        count: normalizedSettings.length
      },
      ip: req.ip
    });

    return res.json({
      success: true,
      message: 'Settings saved successfully.',
      data: {
        updated: normalizedSettings.length,
        keys: normalizedSettings.map((item) => item.key)
      }
    });
  } catch (error) {
    if (connection) {
      await connection.rollback();
    }

    console.error('Bulk update site settings error:', error);

    return sendError(res, 500, 'Unable to save settings.');
  } finally {
    if (connection) {
      connection.release();
    }
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: DELETE SETTING
|--------------------------------------------------------------------------
*/

export const deleteSiteSetting = async (req, res) => {
  try {
    const key = normalizeKey(req.params.key);

    if (!key) {
      return sendError(res, 400, 'Invalid setting key.');
    }

    const [existing] = await pool.execute(
      `
        SELECT \`key\`, \`group\`
        FROM site_settings
        WHERE \`key\` = ?
        LIMIT 1
      `,
      [key]
    );

    if (!existing.length) {
      return sendError(res, 404, 'Setting not found.');
    }

    await pool.execute(
      'DELETE FROM site_settings WHERE `key` = ?',
      [key]
    );

    await logActivity({
      userId: req.user.id,
      action: 'site_setting.deleted',
      entityType: 'site_setting',
      entityId: null,
      meta: {
        key,
        group: existing[0].group
      },
      ip: req.ip
    });

    return res.json({
      success: true,
      message: 'Setting deleted successfully.'
    });
  } catch (error) {
    console.error('Delete site setting error:', error);

    return sendError(res, 500, 'Unable to delete site setting.');
  }
};

/*
|--------------------------------------------------------------------------
| PUBLIC: GET WEBSITE SETTINGS
|--------------------------------------------------------------------------
*/

export const getPublicSiteSettings = async (req, res) => {
  try {
    const placeholders = PUBLIC_GROUPS.map(() => '?').join(', ');

    const [rows] = await pool.execute(
      `
        SELECT
          \`key\`,
          \`value\`,
          \`group\`
        FROM site_settings
        WHERE \`group\` IN (${placeholders})
        ORDER BY \`group\` ASC, \`key\` ASC
      `,
      PUBLIC_GROUPS
    );

    // Never expose settings whose key suggests private credentials.
    const publicRows = rows.filter(
      (row) => !PRIVATE_KEY_PATTERN.test(row.key)
    );

    return res.json({
      success: true,
      data: {
        settings: groupSettings(publicRows)
      }
    });
  } catch (error) {
    console.error('Get public site settings error:', error);

    return sendError(res, 500, 'Unable to load website settings.');
  }
};