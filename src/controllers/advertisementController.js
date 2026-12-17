import db from '../config/db.js';
import { logActivity } from '../services/activityService.js';

const asyncHandler = (fn) => (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch(next);

const validId = (value) => {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const PLACEMENTS = [
    'opening',
    'homepage_banner',
    'sidebar_rectangle',
    'article_inline',
    'search_banner',
    'analytics_banner',
    'home_top',
    'home_sidebar',
    'home_infeed',
    'article_sidebar',
    'article_content',
    'footer',
    'mobile',
];

function parseBoolean(value, defaultValue) {
    if (value === undefined) return defaultValue;

    if ([true, 1, '1', 'true'].includes(value)) return true;
    if ([false, 0, '0', 'false'].includes(value)) return false;

    return null;
}

function parseInteger(value, field, min, max, defaultValue) {
    if (value === undefined) return defaultValue;

    const number = Number(value);

    if (
        !Number.isSafeInteger(number) ||
        number < min ||
        number > max
    ) {
        throw new Error(`${field} must be between ${min} and ${max}.`);
    }

    return number;
}

function parseDate(value, field) {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;

    if (typeof value !== 'string') {
        throw new Error(`${field} must be a valid date.`);
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        throw new Error(`${field} must be a valid date.`);
    }

    return date;
}

function validateTargetUrl(value) {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;

    if (typeof value !== 'string' || value.length > 500) {
        throw new Error('Advertisement target URL must not exceed 500 characters.');
    }

    let url;

    try {
        url = new URL(value);
    } catch {
        throw new Error('Enter a valid advertisement target URL.');
    }

    if (!['http:', 'https:'].includes(url.protocol)) {
        throw new Error('Only HTTP and HTTPS advertisement links are allowed.');
    }

    return url.toString();
}

function normalizeDevice(value) {
    if (value && ['mobile', 'desktop', 'tablet'].includes(value)) {
        return value;
    }

    const ua = String(value || '').toLowerCase();

    if (/ipad|tablet|playbook|silk/.test(ua)) return 'tablet';

    if (/mobile|iphone|ipod|android/.test(ua)) return 'mobile';

    return 'desktop';
}

function getDevice(req) {
    const requested = req.body?.device || req.query?.device;

    if (requested && ['mobile', 'desktop', 'tablet'].includes(requested)) {
        return requested;
    }

    return normalizeDevice(req.get('user-agent'));
}

function deviceAllowed(ad, device) {
    if (device === 'mobile' || device === 'tablet') {
        return Boolean(ad.show_mobile);
    }

    return Boolean(ad.show_desktop);
}

function dateRange(query) {
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;

    const toDate = query.to || new Date().toISOString().slice(0, 10);

    const defaultFromDate = new Date();
    defaultFromDate.setUTCDate(defaultFromDate.getUTCDate() - 29);

    const fromDate =
        query.from || defaultFromDate.toISOString().slice(0, 10);

    if (!datePattern.test(fromDate) || !datePattern.test(toDate)) {
        throw new Error('Date filters must use YYYY-MM-DD format.');
    }

    const from = new Date(`${fromDate}T00:00:00.000Z`);
    const to = new Date(`${toDate}T00:00:00.000Z`);

    if (
        Number.isNaN(from.getTime()) ||
        Number.isNaN(to.getTime()) ||
        from > to
    ) {
        throw new Error('Invalid analytics date range.');
    }

    return { fromDate, toDate };
}

function mapAdvertisement(ad) {
    return {
        ...ad,
        is_active: Boolean(ad.is_active),
        show_desktop: Boolean(ad.show_desktop),
        show_mobile: Boolean(ad.show_mobile),
        is_sample: Boolean(ad.is_sample),
        width: ad.width === null ? null : Number(ad.width),
        height: ad.height === null ? null : Number(ad.height),
        impressions_count: Number(ad.impressions_count || 0),
        clicks_count: Number(ad.clicks_count || 0),
        display_seconds: Number(ad.display_seconds || 10),
        frequency_hours: Number(ad.frequency_hours || 12),
        priority: Number(ad.priority || 0),
    };
}

const advertisementSelect = `
  SELECT
    a.id,
    a.title,
    a.advertiser,
    a.description,
    a.placement,
    a.target_url,
    a.alt_text,

    a.show_desktop,
    a.show_mobile,

    a.starts_at,
    a.ends_at,
    a.is_active,
    a.priority,
    a.display_seconds,
    a.frequency_hours,

    a.impressions_count,
    a.clicks_count,

    a.is_sample,
    a.created_at,
    a.updated_at,

    a.image_media_id,
    a.mobile_image_media_id,

    desktop.url AS image_url,
    desktop.thumb_url AS image_thumb_url,
    desktop.width,
    desktop.height,

    mobile.url AS mobile_image_url,
    mobile.thumb_url AS mobile_image_thumb_url,

    CASE
      WHEN a.is_active = 0 THEN 'inactive'
      WHEN a.starts_at IS NOT NULL AND a.starts_at > NOW() THEN 'scheduled'
      WHEN a.ends_at IS NOT NULL AND a.ends_at < NOW() THEN 'expired'
      ELSE 'active'
    END AS display_status

  FROM advertisements a

  LEFT JOIN media desktop
    ON desktop.id = a.image_media_id

  LEFT JOIN media mobile
    ON mobile.id = a.mobile_image_media_id
`;

async function findAdvertisement(id) {
    const [rows] = await db.query(
        `${advertisementSelect} WHERE a.id = ? LIMIT 1`,
        [id]
    );

    return rows[0] ? mapAdvertisement(rows[0]) : null;
}

async function validateMediaImage(mediaId) {
    if (mediaId === null || mediaId === undefined) return null;

    const id = validId(mediaId);

    if (!id) {
        throw new Error('Invalid advertisement image ID.');
    }

    const [rows] = await db.query(
        `SELECT id
     FROM media
     WHERE id = ? AND type = 'image'
     LIMIT 1`,
        [id]
    );

    if (!rows.length) {
        throw new Error('Advertisement image does not exist.');
    }

    return id;
}

function validateDatePair(startsAt, endsAt) {
    if (
        startsAt instanceof Date &&
        endsAt instanceof Date &&
        startsAt > endsAt
    ) {
        throw new Error('Campaign end date must be after its start date.');
    }
}

// ============================================
// ADMIN: LIST ADVERTISEMENTS
// ============================================

export const getAdvertisements = asyncHandler(async (req, res) => {
    const page = Math.max(
        1,
        Number.parseInt(req.query.page, 10) || 1
    );

    const limit = Math.min(
        100,
        Math.max(1, Number.parseInt(req.query.limit, 10) || 20)
    );

    const search = String(req.query.search || '').trim();
    const placement = String(req.query.placement || '').trim();
    const status = String(req.query.status || 'all').trim();

    if (placement && !PLACEMENTS.includes(placement)) {
        return res.status(400).json({
            success: false,
            message: 'Invalid advertisement placement.',
        });
    }

    if (!['all', 'active', 'inactive', 'scheduled', 'expired'].includes(status)) {
        return res.status(400).json({
            success: false,
            message: 'Invalid advertisement status.',
        });
    }

    const conditions = [];
    const params = [];

    if (search) {
        conditions.push(
            '(a.title LIKE ? OR a.advertiser LIKE ? OR a.description LIKE ?)'
        );

        const term = `%${search}%`;
        params.push(term, term, term);
    }

    if (placement) {
        conditions.push('a.placement = ?');
        params.push(placement);
    }

    if (status === 'active') {
        conditions.push(`
      a.is_active = 1
      AND (a.starts_at IS NULL OR a.starts_at <= NOW())
      AND (a.ends_at IS NULL OR a.ends_at >= NOW())
    `);
    } else if (status === 'inactive') {
        conditions.push('a.is_active = 0');
    } else if (status === 'scheduled') {
        conditions.push(
            'a.is_active = 1 AND a.starts_at > NOW()'
        );
    } else if (status === 'expired') {
        conditions.push(
            'a.is_active = 1 AND a.ends_at < NOW()'
        );
    }

    const where = conditions.length
        ? `WHERE ${conditions.join(' AND ')}`
        : '';

    const [countRows] = await db.query(
        `SELECT COUNT(*) AS total
     FROM advertisements a
     ${where}`,
        params
    );

    const total = Number(countRows[0]?.total || 0);
    const offset = (page - 1) * limit;

    const [rows] = await db.query(
        `${advertisementSelect}
     ${where}
     ORDER BY a.priority DESC, a.created_at DESC, a.id DESC
     LIMIT ? OFFSET ?`,
        [...params, limit, offset]
    );

    res.json({
        success: true,
        advertisements: rows.map(mapAdvertisement),
        placements: PLACEMENTS,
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
// ADMIN: GET ONE ADVERTISEMENT
// ============================================

export const getAdvertisement = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid advertisement ID.',
        });
    }

    const advertisement = await findAdvertisement(id);

    if (!advertisement) {
        return res.status(404).json({
            success: false,
            message: 'Advertisement not found.',
        });
    }

    res.json({
        success: true,
        advertisement,
    });
});

// ============================================
// ADMIN: CREATE ADVERTISEMENT
// ============================================

export const createAdvertisement = asyncHandler(async (req, res) => {
    const title = String(req.body.title || '').trim();
    const advertiser = String(req.body.advertiser || '').trim();
    const description = req.body.description == null
        ? null
        : String(req.body.description).trim();

    const placement = String(req.body.placement || '').trim();

    if (!title || title.length > 200) {
        return res.status(400).json({
            success: false,
            message: 'Advertisement title is required and must not exceed 200 characters.',
        });
    }

    if (advertiser.length > 160 || (description && description.length > 65535)) {
        return res.status(400).json({
            success: false,
            message: 'Advertiser or description is too long.',
        });
    }

    if (!PLACEMENTS.includes(placement)) {
        return res.status(400).json({
            success: false,
            message: 'Select a valid advertisement placement.',
        });
    }

    let targetUrl;
    let startsAt;
    let endsAt;
    let altText;

    try {
        targetUrl = validateTargetUrl(req.body.target_url);
        startsAt = parseDate(req.body.starts_at, 'Start date');
        endsAt = parseDate(req.body.ends_at, 'End date');
        validateDatePair(startsAt, endsAt);

        altText = req.body.alt_text == null
            ? null
            : String(req.body.alt_text).trim();

        if (altText && altText.length > 255) {
            throw new Error('Alternative text must not exceed 255 characters.');
        }

    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message,
        });
    }

    let imageMediaId;
    let mobileImageMediaId;

    try {
        imageMediaId = await validateMediaImage(req.body.image_media_id);

        if (!imageMediaId) {
            throw new Error('A desktop advertisement image is required.');
        }

        mobileImageMediaId = await validateMediaImage(
            req.body.mobile_image_media_id ?? null
        );

    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message,
        });
    }

    let showDesktop;
    let showMobile;
    let isActive;
    let priority;
    let displaySeconds;
    let frequencyHours;

    try {
        showDesktop = parseBoolean(req.body.show_desktop, true);
        showMobile = parseBoolean(req.body.show_mobile, true);
        isActive = parseBoolean(req.body.is_active, true);

        priority = parseInteger(
            req.body.priority,
            'Priority',
            0,
            100000,
            0
        );

        displaySeconds = parseInteger(
            req.body.display_seconds,
            'Display seconds',
            1,
            300,
            10
        );

        frequencyHours = parseInteger(
            req.body.frequency_hours,
            'Frequency hours',
            0,
            720,
            12
        );

        if ([showDesktop, showMobile, isActive].includes(null)) {
            throw new Error('Invalid advertisement visibility settings.');
        }

        if (!showDesktop && !showMobile) {
            throw new Error('Advertisement must be enabled for desktop or mobile.');
        }

    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message,
        });
    }

    const [result] = await db.query(
        `INSERT INTO advertisements (
      title,
      advertiser,
      description,
      placement,
      target_url,
      alt_text,
      show_desktop,
      show_mobile,
      starts_at,
      ends_at,
      is_active,
      priority,
      display_seconds,
      frequency_hours,
      impressions_count,
      clicks_count,
      is_sample,
      created_at,
      updated_at,
      image_media_id,
      mobile_image_media_id
    )
    VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      0, 0, 0, NOW(), NOW(), ?, ?
    )`,
        [
            title,
            advertiser || null,
            description,
            placement,
            targetUrl,
            altText,
            showDesktop ? 1 : 0,
            showMobile ? 1 : 0,
            startsAt,
            endsAt,
            isActive ? 1 : 0,
            priority,
            displaySeconds,
            frequencyHours,
            imageMediaId,
            mobileImageMediaId,
        ]
    );

    await logActivity({
        userId: req.user.id,
        action: 'advertisement.created',
        entityType: 'advertisement',
        entityId: result.insertId,
        meta: { title, placement, advertiser },
        ip: req.ip,
    });

    res.status(201).json({
        success: true,
        message: 'Advertisement created successfully.',
        advertisement: await findAdvertisement(result.insertId),
    });
});

// ============================================
// ADMIN: UPDATE ADVERTISEMENT
// ============================================

export const updateAdvertisement = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid advertisement ID.',
        });
    }

    const existing = await findAdvertisement(id);

    if (!existing) {
        return res.status(404).json({
            success: false,
            message: 'Advertisement not found.',
        });
    }

    if (existing.is_sample) {
        return res.status(409).json({
            success: false,
            message: 'Sample advertisements cannot be modified.',
        });
    }

    const updates = [];
    const values = [];

    try {
        const textFields = {
            title: 200,
            advertiser: 160,
            description: 65535,
            alt_text: 255,
        };

        for (const [field, maxLength] of Object.entries(textFields)) {
            if (!Object.hasOwn(req.body, field)) continue;

            const value = req.body[field] === null
                ? null
                : String(req.body[field]).trim();

            if (
                field === 'title' && !value ||
                value !== null && value.length > maxLength
            ) {
                throw new Error(`Invalid ${field}.`);
            }

            updates.push(`${field} = ?`);
            values.push(value || null);
        }

        if (Object.hasOwn(req.body, 'placement')) {
            const placement = String(req.body.placement || '').trim();

            if (!PLACEMENTS.includes(placement)) {
                throw new Error('Invalid advertisement placement.');
            }

            updates.push('placement = ?');
            values.push(placement);
        }

        if (Object.hasOwn(req.body, 'target_url')) {
            updates.push('target_url = ?');
            values.push(validateTargetUrl(req.body.target_url));
        }

        for (const field of ['show_desktop', 'show_mobile', 'is_active']) {
            if (!Object.hasOwn(req.body, field)) continue;

            const value = parseBoolean(req.body[field]);

            if (value === null) {
                throw new Error(`Invalid ${field} value.`);
            }

            updates.push(`${field} = ?`);
            values.push(value ? 1 : 0);
        }

        for (const field of ['priority', 'display_seconds', 'frequency_hours']) {
            if (!Object.hasOwn(req.body, field)) continue;

            const limits = {
                priority: [0, 100000, 0],
                display_seconds: [1, 300, 10],
                frequency_hours: [0, 720, 12],
            };

            const [min, max, fallback] = limits[field];

            const value = parseInteger(
                req.body[field],
                field,
                min,
                max,
                fallback
            );

            updates.push(`${field} = ?`);
            values.push(value);
        }

        if (Object.hasOwn(req.body, 'starts_at')) {
            updates.push('starts_at = ?');
            values.push(parseDate(req.body.starts_at, 'Start date'));
        }

        if (Object.hasOwn(req.body, 'ends_at')) {
            updates.push('ends_at = ?');
            values.push(parseDate(req.body.ends_at, 'End date'));
        }

        if (
            Object.hasOwn(req.body, 'starts_at') ||
            Object.hasOwn(req.body, 'ends_at')
        ) {
            const newStart = Object.hasOwn(req.body, 'starts_at')
                ? parseDate(req.body.starts_at, 'Start date')
                : existing.starts_at ? new Date(existing.starts_at) : null;

            const newEnd = Object.hasOwn(req.body, 'ends_at')
                ? parseDate(req.body.ends_at, 'End date')
                : existing.ends_at ? new Date(existing.ends_at) : null;

            validateDatePair(newStart, newEnd);
        }

        if (Object.hasOwn(req.body, 'image_media_id')) {
            const imageId = await validateMediaImage(req.body.image_media_id);

            if (!imageId) {
                throw new Error('A desktop advertisement image is required.');
            }

            updates.push('image_media_id = ?');
            values.push(imageId);
        }

        if (Object.hasOwn(req.body, 'mobile_image_media_id')) {
            const mobileId = await validateMediaImage(
                req.body.mobile_image_media_id
            );

            updates.push('mobile_image_media_id = ?');
            values.push(mobileId);
        }

        const showDesktop = Object.hasOwn(req.body, 'show_desktop')
            ? parseBoolean(req.body.show_desktop)
            : existing.show_desktop;

        const showMobile = Object.hasOwn(req.body, 'show_mobile')
            ? parseBoolean(req.body.show_mobile)
            : existing.show_mobile;

        if (!showDesktop && !showMobile) {
            throw new Error('Advertisement must be enabled for desktop or mobile.');
        }

    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message,
        });
    }

    if (!updates.length) {
        return res.status(400).json({
            success: false,
            message: 'No advertisement fields were provided.',
        });
    }

    updates.push('updated_at = NOW()');

    await db.query(
        `UPDATE advertisements
     SET ${updates.join(', ')}
     WHERE id = ?`,
        [...values, id]
    );

    await logActivity({
        userId: req.user.id,
        action: 'advertisement.updated',
        entityType: 'advertisement',
        entityId: id,
        meta: { fields: Object.keys(req.body) },
        ip: req.ip,
    });

    res.json({
        success: true,
        message: 'Advertisement updated successfully.',
        advertisement: await findAdvertisement(id),
    });
});

// ============================================
// ADMIN: ACTIVATE / DEACTIVATE
// ============================================

export const updateAdvertisementStatus = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);
    const isActive = parseBoolean(req.body.is_active);

    if (!id || isActive === null) {
        return res.status(400).json({
            success: false,
            message: 'Valid advertisement ID and status are required.',
        });
    }

    const [rows] = await db.query(
        'SELECT id, is_sample FROM advertisements WHERE id = ? LIMIT 1',
        [id]
    );

    if (!rows.length) {
        return res.status(404).json({
            success: false,
            message: 'Advertisement not found.',
        });
    }

    if (rows[0].is_sample) {
        return res.status(409).json({
            success: false,
            message: 'Sample advertisements cannot be modified.',
        });
    }

    await db.query(
        `UPDATE advertisements
     SET is_active = ?, updated_at = NOW()
     WHERE id = ?`,
        [isActive ? 1 : 0, id]
    );

    await logActivity({
        userId: req.user.id,
        action: isActive ? 'advertisement.activated' : 'advertisement.deactivated',
        entityType: 'advertisement',
        entityId: id,
        ip: req.ip,
    });

    res.json({
        success: true,
        message: isActive
            ? 'Advertisement activated successfully.'
            : 'Advertisement deactivated successfully.',
    });
});

// ============================================
// ADMIN: DELETE ADVERTISEMENT
// ============================================

export const deleteAdvertisement = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid advertisement ID.',
        });
    }

    const [rows] = await db.query(
        `SELECT id, title, is_sample
     FROM advertisements
     WHERE id = ?
     LIMIT 1`,
        [id]
    );

    const advertisement = rows[0];

    if (!advertisement) {
        return res.status(404).json({
            success: false,
            message: 'Advertisement not found.',
        });
    }

    if (advertisement.is_sample) {
        return res.status(409).json({
            success: false,
            message: 'Sample advertisements cannot be deleted.',
        });
    }

    await db.query(
        'DELETE FROM advertisements WHERE id = ?',
        [id]
    );

    await logActivity({
        userId: req.user.id,
        action: 'advertisement.deleted',
        entityType: 'advertisement',
        entityId: id,
        meta: { title: advertisement.title },
        ip: req.ip,
    });

    res.json({
        success: true,
        message: 'Advertisement deleted successfully.',
    });
});

// ============================================
// PUBLIC: GET ADS FOR ONE PLACEMENT
// ============================================

export const getPublicAdvertisements = asyncHandler(async (req, res) => {
    const placement = String(req.query.placement || '').trim();

    if (!PLACEMENTS.includes(placement)) {
        return res.status(400).json({
            success: false,
            message: 'A valid advertisement placement is required.',
            placements: PLACEMENTS,
        });
    }

    const device = getDevice(req);
    const visibilityColumn =
        device === 'mobile' || device === 'tablet'
            ? 'a.show_mobile'
            : 'a.show_desktop';

    const [rows] = await db.query(
        `${advertisementSelect}

     WHERE
       a.placement = ?
       AND a.is_active = 1
       AND ${visibilityColumn} = 1
       AND (a.starts_at IS NULL OR a.starts_at <= NOW())
       AND (a.ends_at IS NULL OR a.ends_at >= NOW())

     ORDER BY
       a.priority DESC,
       a.created_at DESC,
       a.id DESC

     LIMIT 10`,
        [placement]
    );

    res.json({
        success: true,
        placement,
        device,
        advertisements: rows.map((ad) => ({
            ...mapAdvertisement(ad),
            click_url: `/api/advertisements/${ad.id}/click`,
        })),
    });
});

// ============================================
// PUBLIC: RECORD IMPRESSION
// ============================================

export const recordAdvertisementImpression = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);
    const device = getDevice(req);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid advertisement ID.',
        });
    }

    const [rows] = await db.query(
        `SELECT
      id,
      placement,
      show_desktop,
      show_mobile

     FROM advertisements

     WHERE
       id = ?
       AND is_active = 1
       AND (starts_at IS NULL OR starts_at <= NOW())
       AND (ends_at IS NULL OR ends_at >= NOW())

     LIMIT 1`,
        [id]
    );

    const ad = rows[0];

    if (!ad || !deviceAllowed(ad, device)) {
        return res.status(404).json({
            success: false,
            message: 'Advertisement is not available.',
        });
    }

    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        await connection.query(
            `INSERT INTO ad_impressions (device, created_at, ad_id)
       VALUES (?, NOW(), ?)`,
            [device, id]
        );

        await connection.query(
            `UPDATE advertisements
       SET impressions_count = impressions_count + 1
       WHERE id = ?`,
            [id]
        );

        await connection.commit();

    } catch (error) {
        await connection.rollback();
        throw error;

    } finally {
        connection.release();
    }

    res.status(201).json({
        success: true,
        tracked: true,
        message: 'Advertisement impression recorded.',
    });
});

// ============================================
// PUBLIC: TRACK CLICK AND REDIRECT
// ============================================

export const trackAdvertisementClick = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);
    const device = getDevice(req);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid advertisement ID.',
        });
    }

    const [rows] = await db.query(
        `SELECT
      id,
      target_url,
      show_desktop,
      show_mobile

     FROM advertisements

     WHERE
       id = ?
       AND is_active = 1
       AND target_url IS NOT NULL
       AND target_url <> ''
       AND (starts_at IS NULL OR starts_at <= NOW())
       AND (ends_at IS NULL OR ends_at >= NOW())

     LIMIT 1`,
        [id]
    );

    const ad = rows[0];

    if (!ad || !deviceAllowed(ad, device)) {
        return res.status(404).json({
            success: false,
            message: 'Advertisement is not available.',
        });
    }

    const targetUrl = validateTargetUrl(ad.target_url);

    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        await connection.query(
            `INSERT INTO ad_clicks (device, created_at, ad_id)
       VALUES (?, NOW(), ?)`,
            [device, id]
        );

        await connection.query(
            `UPDATE advertisements
       SET clicks_count = clicks_count + 1
       WHERE id = ?`,
            [id]
        );

        await connection.commit();

    } catch (error) {
        await connection.rollback();
        throw error;

    } finally {
        connection.release();
    }

    return res.redirect(302, targetUrl);
});

// ============================================
// ADMIN: OVERALL AD ANALYTICS
// ============================================

export const getAdvertisementAnalytics = asyncHandler(async (req, res) => {
    let range;

    try {
        range = dateRange(req.query);
    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message,
        });
    }

    const { fromDate, toDate } = range;

    const [
        summaryResult,
        impressionTrendResult,
        clickTrendResult,
        placementResult,
        topAdsResult,
    ] = await Promise.all([

        db.query(
            `SELECT
        COUNT(*) AS impressions,
        COUNT(DISTINCT ad_id) AS ads_with_impressions,
        SUM(device = 'mobile') AS mobile_impressions,
        SUM(device = 'desktop') AS desktop_impressions,
        SUM(device = 'tablet') AS tablet_impressions
       FROM ad_impressions
       WHERE created_at >= ?
         AND created_at < DATE_ADD(?, INTERVAL 1 DAY)`,
            [fromDate, toDate]
        ),

        db.query(
            `SELECT
        DATE_FORMAT(created_at, '%Y-%m-%d') AS date,
        COUNT(*) AS impressions
       FROM ad_impressions
       WHERE created_at >= ?
         AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
       GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')
       ORDER BY DATE_FORMAT(created_at, '%Y-%m-%d') ASC`,
            [fromDate, toDate]
        ),

        db.query(
            `SELECT
        DATE_FORMAT(created_at, '%Y-%m-%d') AS date,
        COUNT(*) AS clicks
       FROM ad_clicks
       WHERE created_at >= ?
         AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
       GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')
       ORDER BY DATE_FORMAT(created_at, '%Y-%m-%d') ASC`,
            [fromDate, toDate]
        ),

        db.query(
            `SELECT
    a.placement,
    COALESCE(SUM(ai.impressions), 0) AS impressions,
    COALESCE(SUM(ac.clicks), 0) AS clicks

   FROM advertisements a

   LEFT JOIN (
     SELECT
       ad_id,
       COUNT(*) AS impressions
     FROM ad_impressions
     WHERE created_at >= ?
       AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
     GROUP BY ad_id
   ) ai ON ai.ad_id = a.id

   LEFT JOIN (
     SELECT
       ad_id,
       COUNT(*) AS clicks
     FROM ad_clicks
     WHERE created_at >= ?
       AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
     GROUP BY ad_id
   ) ac ON ac.ad_id = a.id

   GROUP BY a.placement

   ORDER BY impressions DESC, clicks DESC`,
            [fromDate, toDate, fromDate, toDate]
        ),

        db.query(
            `SELECT
        a.id,
        a.title,
        a.advertiser,
        a.placement,
        a.impressions_count,
        a.clicks_count

       FROM advertisements a

       ORDER BY a.clicks_count DESC, a.impressions_count DESC

       LIMIT 10`
        ),
    ]);

    const summary = summaryResult[0][0] || {};
    const impressions = Number(summary.impressions || 0);

    const [clickRows] = await db.query(
        `SELECT
      COUNT(*) AS clicks,
      SUM(device = 'mobile') AS mobile_clicks,
      SUM(device = 'desktop') AS desktop_clicks,
      SUM(device = 'tablet') AS tablet_clicks
     FROM ad_clicks
     WHERE created_at >= ?
       AND created_at < DATE_ADD(?, INTERVAL 1 DAY)`,
        [fromDate, toDate]
    );

    const clicks = Number(clickRows[0]?.clicks || 0);

    res.json({
        success: true,
        period: {
            from: fromDate,
            to: toDate,
        },
        summary: {
            impressions,
            clicks,
            ctr: impressions
                ? Number(((clicks / impressions) * 100).toFixed(2))
                : 0,
            mobileImpressions: Number(summary.mobile_impressions || 0),
            desktopImpressions: Number(summary.desktop_impressions || 0),
            tabletImpressions: Number(summary.tablet_impressions || 0),
            mobileClicks: Number(clickRows[0]?.mobile_clicks || 0),
            desktopClicks: Number(clickRows[0]?.desktop_clicks || 0),
            tabletClicks: Number(clickRows[0]?.tablet_clicks || 0),
        },
        impressionTrend: impressionTrendResult[0],
        clickTrend: clickTrendResult[0],
        placementPerformance: placementResult[0].map((item) => {
            const itemImpressions = Number(item.impressions || 0);
            const itemClicks = Number(item.clicks || 0);

            return {
                ...item,
                impressions: itemImpressions,
                clicks: itemClicks,
                ctr: itemImpressions
                    ? Number(((itemClicks / itemImpressions) * 100).toFixed(2))
                    : 0,
            };
        }),
        topAdvertisements: topAdsResult[0],
    });
});

// ============================================
// ADMIN: INDIVIDUAL AD ANALYTICS
// ============================================

export const getSingleAdvertisementAnalytics = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid advertisement ID.',
        });
    }

    const advertisement = await findAdvertisement(id);

    if (!advertisement) {
        return res.status(404).json({
            success: false,
            message: 'Advertisement not found.',
        });
    }

    let range;

    try {
        range = dateRange(req.query);
    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message,
        });
    }

    const { fromDate, toDate } = range;

    const [impressionsResult, clicksResult, impressionTrend, clickTrend] =
        await Promise.all([

            db.query(
                `SELECT
          COUNT(*) AS total,
          SUM(device = 'mobile') AS mobile,
          SUM(device = 'desktop') AS desktop,
          SUM(device = 'tablet') AS tablet
         FROM ad_impressions
         WHERE ad_id = ?
           AND created_at >= ?
           AND created_at < DATE_ADD(?, INTERVAL 1 DAY)`,
                [id, fromDate, toDate]
            ),

            db.query(
                `SELECT
          COUNT(*) AS total,
          SUM(device = 'mobile') AS mobile,
          SUM(device = 'desktop') AS desktop,
          SUM(device = 'tablet') AS tablet
         FROM ad_clicks
         WHERE ad_id = ?
           AND created_at >= ?
           AND created_at < DATE_ADD(?, INTERVAL 1 DAY)`,
                [id, fromDate, toDate]
            ),

            db.query(
                `SELECT
          DATE_FORMAT(created_at, '%Y-%m-%d') AS date,
          COUNT(*) AS count
         FROM ad_impressions
         WHERE ad_id = ?
           AND created_at >= ?
           AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')
         ORDER BY DATE_FORMAT(created_at, '%Y-%m-%d') ASC`,
                [id, fromDate, toDate]
            ),

            db.query(
                `SELECT
          DATE_FORMAT(created_at, '%Y-%m-%d') AS date,
          COUNT(*) AS count
         FROM ad_clicks
         WHERE ad_id = ?
           AND created_at >= ?
           AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')
         ORDER BY DATE_FORMAT(created_at, '%Y-%m-%d') ASC`,
                [id, fromDate, toDate]
            ),
        ]);

    const impressionStats = impressionsResult[0][0] || {};
    const clickStats = clicksResult[0][0] || {};

    const impressions = Number(impressionStats.total || 0);
    const clicks = Number(clickStats.total || 0);

    res.json({
        success: true,
        advertisement,
        period: {
            from: fromDate,
            to: toDate,
        },
        summary: {
            impressions,
            clicks,
            ctr: impressions
                ? Number(((clicks / impressions) * 100).toFixed(2))
                : 0,
            impressionsByDevice: {
                mobile: Number(impressionStats.mobile || 0),
                desktop: Number(impressionStats.desktop || 0),
                tablet: Number(impressionStats.tablet || 0),
            },
            clicksByDevice: {
                mobile: Number(clickStats.mobile || 0),
                desktop: Number(clickStats.desktop || 0),
                tablet: Number(clickStats.tablet || 0),
            },
        },
        impressionTrend: impressionTrend[0],
        clickTrend: clickTrend[0],
    });
});