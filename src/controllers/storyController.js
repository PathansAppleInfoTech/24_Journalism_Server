import db from '../config/db.js';
import { logActivity } from '../services/activityService.js';

const asyncHandler = (fn) => (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch(next);

const validId = (value) => {
    if (value === null || value === undefined || value === '') return null;

    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

function badRequest(message) {
    const error = new Error(message);
    error.status = 400;
    return error;
}

function normalizeText(value, maxLength, field, nullable = true) {
    if (value === undefined) {
        if (!nullable) {
            throw badRequest(`${field} is required.`);
        }

        return undefined;
    }

    if (value === null && nullable) return null;

    if (typeof value !== 'string') {
        throw badRequest(`${field} must be text.`);
    }

    const text = value.trim();

    if (!text && !nullable) {
        throw badRequest(`${field} is required.`);
    }

    if (text.length > maxLength) {
        throw badRequest(
            `${field} must not exceed ${maxLength} characters.`
        );
    }

    return text || null;
}

function parseInteger(value, field, min, max, defaultValue) {
    if (value === undefined) return defaultValue;

    const number = Number(value);

    if (
        !Number.isSafeInteger(number) ||
        number < min ||
        number > max
    ) {
        throw badRequest(`${field} must be between ${min} and ${max}.`);
    }

    return number;
}

function parseDate(value, field) {
    if (value === null || value === '') return null;

    if (typeof value !== 'string') {
        throw badRequest(`${field} must be a valid date.`);
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        throw badRequest(`${field} must be a valid date.`);
    }

    return date;
}

function validateLink(value) {
    const link = normalizeText(value, 400, 'Slide link');

    if (!link) return null;

    if (
        !link.startsWith('/') &&
        !/^https?:\/\/[^\s]+$/i.test(link)
    ) {
        throw badRequest(
            'Slide links must be internal paths or valid HTTP/HTTPS URLs.'
        );
    }

    if (link.startsWith('//')) {
        throw badRequest('Protocol-relative links are not allowed.');
    }

    return link;
}

async function validateCoverMedia(connection, mediaId) {
    if (mediaId === null || mediaId === undefined) return null;

    const id = validId(mediaId);

    if (!id) throw badRequest('Invalid story cover media ID.');

    const [rows] = await connection.query(
        `SELECT id
     FROM media
     WHERE id = ? AND type = 'image'
     LIMIT 1`,
        [id]
    );

    if (!rows.length) {
        throw badRequest('Story cover must reference an existing image.');
    }

    return id;
}

async function validateArticle(connection, articleId) {
    if (articleId === null || articleId === undefined) return null;

    const id = validId(articleId);

    if (!id) throw badRequest('Invalid linked article ID.');

    const [rows] = await connection.query(
        'SELECT id FROM articles WHERE id = ? LIMIT 1',
        [id]
    );

    if (!rows.length) {
        throw badRequest('Linked article does not exist.');
    }

    return id;
}

async function normalizeSlides(connection, slides) {
    if (!Array.isArray(slides)) {
        throw badRequest('Slides must be an array.');
    }

    if (slides.length > 30) {
        throw badRequest('A story cannot contain more than 30 slides.');
    }

    const normalized = [];

    for (let index = 0; index < slides.length; index += 1) {
        const slide = slides[index];

        if (!slide || typeof slide !== 'object' || Array.isArray(slide)) {
            throw badRequest(`Invalid slide at position ${index + 1}.`);
        }

        const headline = normalizeText(
            slide.headline,
            250,
            'Slide headline'
        );

        const description = normalizeText(
            slide.description,
            500,
            'Slide description'
        );

        const linkUrl = validateLink(slide.link_url);

        const duration = parseInteger(
            slide.duration_sec,
            'Slide duration',
            1,
            60,
            6
        );

        const sortOrder = parseInteger(
            slide.sort_order,
            'Slide order',
            0,
            10000,
            index
        );

        let mediaId = null;
        let mediaType = null;

        if (slide.media_id !== undefined && slide.media_id !== null) {
            mediaId = validId(slide.media_id);

            if (!mediaId) {
                throw badRequest(`Invalid media ID in slide ${index + 1}.`);
            }

            const [mediaRows] = await connection.query(
                `SELECT id, type
         FROM media
         WHERE id = ?
         LIMIT 1`,
                [mediaId]
            );

            if (!mediaRows.length) {
                throw badRequest(`Media in slide ${index + 1} does not exist.`);
            }

            mediaType = mediaRows[0].type;
        }

        normalized.push({
            headline,
            description,
            linkUrl,
            duration,
            sortOrder,
            mediaId,
            mediaType,
        });
    }

    return normalized;
}

async function insertSlides(connection, storyId, slides) {
    for (const slide of slides) {
        await connection.query(
            `INSERT INTO story_slides (
        headline,
        description,
        link_url,
        duration_sec,
        sort_order,
        story_id,
        media_id
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
                slide.headline,
                slide.description,
                slide.linkUrl,
                slide.duration,
                slide.sortOrder,
                storyId,
                slide.mediaId,
            ]
        );
    }
}

async function getStorySlides(connection, storyId) {
    const [rows] = await connection.query(
        `SELECT
      ss.id,
      ss.headline,
      ss.description,
      ss.link_url,
      ss.duration_sec,
      ss.sort_order,
      ss.story_id,
      ss.media_id,

      m.url AS media_url,
      m.thumb_url AS media_thumb_url,
      m.type AS media_type,
      m.mime_type

    FROM story_slides ss

    LEFT JOIN media m
      ON m.id = ss.media_id

    WHERE ss.story_id = ?

    ORDER BY ss.sort_order ASC, ss.id ASC`,
        [storyId]
    );

    return rows;
}

async function findStory(connection, storyId) {
    const [rows] = await connection.query(
        `SELECT
      s.id,
      s.title,
      s.publisher_label,
      s.status,
      s.publish_at,
      s.expiry_hours,
      s.expires_at,
      s.sort_order,
      s.is_sample,
      s.created_at,
      s.updated_at,
      s.cover_media_id,
      s.link_article_id,

      cm.url AS cover_image_url,
      cm.thumb_url AS cover_image_thumb,

      a.title AS linked_article_title,
      a.slug AS linked_article_slug,

      CASE
        WHEN s.status = 'draft' THEN 'draft'
        WHEN s.publish_at > NOW() THEN 'scheduled'
        WHEN s.expires_at IS NOT NULL AND s.expires_at <= NOW()
          THEN 'expired'
        ELSE 'published'
      END AS display_status

    FROM stories s

    LEFT JOIN media cm
      ON cm.id = s.cover_media_id

    LEFT JOIN articles a
      ON a.id = s.link_article_id

    WHERE s.id = ?

    LIMIT 1`,
        [storyId]
    );

    if (!rows.length) return null;

    const story = rows[0];

    story.slides = await getStorySlides(connection, storyId);

    story.is_sample = Boolean(story.is_sample);

    return story;
}

async function getPublicStoryRows(connection, storyIds) {
    if (!storyIds.length) return [];

    const placeholders = storyIds.map(() => '?').join(',');

    const [slides] = await connection.query(
        `SELECT
      ss.id,
      ss.headline,
      ss.description,
      ss.link_url,
      ss.duration_sec,
      ss.sort_order,
      ss.story_id,

      ss.media_id,
      m.url AS media_url,
      m.thumb_url AS media_thumb_url,
      m.type AS media_type

    FROM story_slides ss

    LEFT JOIN media m
      ON m.id = ss.media_id

    WHERE ss.story_id IN (${placeholders})

    ORDER BY ss.sort_order ASC, ss.id ASC`,
        storyIds
    );

    const slidesByStory = new Map();

    for (const slide of slides) {
        if (!slidesByStory.has(slide.story_id)) {
            slidesByStory.set(slide.story_id, []);
        }

        slidesByStory.get(slide.story_id).push(slide);
    }

    return slidesByStory;
}

// ============================================
// ADMIN: LIST STORIES
// ============================================

export const getStories = asyncHandler(async (req, res) => {
    const page = Math.max(
        1,
        Number.parseInt(req.query.page, 10) || 1
    );

    const limit = Math.min(
        100,
        Math.max(1, Number.parseInt(req.query.limit, 10) || 20)
    );

    const search = String(req.query.search || '').trim();
    const status = String(req.query.status || 'all');

    if (!['all', 'draft', 'published', 'scheduled', 'expired'].includes(status)) {
        return res.status(400).json({
            success: false,
            message: 'Invalid story status filter.',
        });
    }

    const conditions = [];
    const params = [];

    if (search) {
        conditions.push(
            '(s.title LIKE ? OR s.publisher_label LIKE ?)'
        );

        const term = `%${search}%`;
        params.push(term, term);
    }

    if (status === 'draft') {
        conditions.push(`s.status = 'draft'`);
    } else if (status === 'published') {
        conditions.push(`
      s.status = 'published'
      AND (s.publish_at IS NULL OR s.publish_at <= NOW())
      AND (s.expires_at IS NULL OR s.expires_at > NOW())
    `);
    } else if (status === 'scheduled') {
        conditions.push(`
      s.status = 'published'
      AND s.publish_at > NOW()
    `);
    } else if (status === 'expired') {
        conditions.push(`
      s.status = 'published'
      AND s.expires_at IS NOT NULL
      AND s.expires_at <= NOW()
    `);
    }

    const where = conditions.length
        ? `WHERE ${conditions.join(' AND ')}`
        : '';

    const [countRows] = await db.query(
        `SELECT COUNT(*) AS total
     FROM stories s
     ${where}`,
        params
    );

    const total = Number(countRows[0]?.total || 0);
    const offset = (page - 1) * limit;

    const [rows] = await db.query(
        `SELECT
      s.*,
      cm.url AS cover_image_url,
      cm.thumb_url AS cover_image_thumb,
      a.title AS linked_article_title,
      a.slug AS linked_article_slug,

      (SELECT COUNT(*)
       FROM story_slides ss
       WHERE ss.story_id = s.id) AS slide_count,

      CASE
        WHEN s.status = 'draft' THEN 'draft'
        WHEN s.publish_at > NOW() THEN 'scheduled'
        WHEN s.expires_at IS NOT NULL AND s.expires_at <= NOW()
          THEN 'expired'
        ELSE 'published'
      END AS display_status

    FROM stories s

    LEFT JOIN media cm
      ON cm.id = s.cover_media_id

    LEFT JOIN articles a
      ON a.id = s.link_article_id

    ${where}

    ORDER BY s.sort_order ASC, s.created_at DESC, s.id DESC

    LIMIT ? OFFSET ?`,
        [...params, limit, offset]
    );

    res.json({
        success: true,
        stories: rows.map((story) => ({
            ...story,
            is_sample: Boolean(story.is_sample),
            slide_count: Number(story.slide_count),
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
// ADMIN: GET STORY DETAILS
// ============================================

export const getStory = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid story ID.',
        });
    }

    const story = await findStory(db, id);

    if (!story) {
        return res.status(404).json({
            success: false,
            message: 'Story not found.',
        });
    }

    res.json({
        success: true,
        story,
    });
});

// ============================================
// ADMIN: CREATE STORY
// ============================================

export const createStory = asyncHandler(async (req, res) => {
    const title = normalizeText(
        req.body.title,
        200,
        'Story title',
        false
    );

    const publisherLabel = normalizeText(
        req.body.publisher_label,
        100,
        'Publisher label'
    );

    const expiryHours = parseInteger(
        req.body.expiry_hours,
        'Expiry hours',
        1,
        720,
        24
    );

    const sortOrder = parseInteger(
        req.body.sort_order,
        'Sort order',
        0,
        100000,
        0
    );

    const status = req.body.status || 'draft';

    if (!['draft', 'published'].includes(status)) {
        throw badRequest('Story status must be draft or published. Use the scheduling endpoint for future publication.');
    }

    if (
        status === 'published' &&
        !(await canPublish(req.user))
    ) {
        return res.status(403).json({
            success: false,
            message: 'You do not have permission to publish stories.',
        });
    }

    const publishAtInput = req.body.publish_at === undefined
        ? null
        : parseDate(req.body.publish_at, 'Publication date');

    if (status === 'draft' && publishAtInput) {
        throw badRequest('Draft stories cannot have a publication date. Use the scheduling endpoint.');
    }

    const coverMediaId = req.body.cover_media_id ?? null;
    const linkArticleId = req.body.link_article_id ?? null;

    const slides = await normalizeSlides(
        db,
        req.body.slides ?? []
    );

    const connection = await db.getConnection();

    let storyId;

    try {
        await connection.beginTransaction();

        const coverId = await validateCoverMedia(
            connection,
            coverMediaId
        );

        const articleId = await validateArticle(
            connection,
            linkArticleId
        );

        const publicationDate = status === 'published'
            ? (publishAtInput || new Date())
            : null;

        const expiryDate = publicationDate
            ? new Date(
                publicationDate.getTime() +
                expiryHours * 60 * 60 * 1000
            )
            : null;

        const [result] = await connection.query(
            `INSERT INTO stories (
        title,
        publisher_label,
        status,
        publish_at,
        expiry_hours,
        expires_at,
        sort_order,
        is_sample,
        created_at,
        updated_at,
        cover_media_id,
        link_article_id
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, NOW(), NOW(), ?, ?)`,
            [
                title,
                publisherLabel,
                status,
                publicationDate,
                expiryHours,
                expiryDate,
                sortOrder,
                coverId,
                articleId,
            ]
        );

        storyId = result.insertId;

        await insertSlides(connection, storyId, slides);

        await connection.commit();

    } catch (error) {
        await connection.rollback();
        throw error;

    } finally {
        connection.release();
    }

    await logActivity({
        userId: req.user.id,
        action: 'story.created',
        entityType: 'story',
        entityId: storyId,
        meta: {
            title,
            status,
            slideCount: slides.length,
        },
        ip: req.ip,
    });

    const story = await findStory(db, storyId);

    res.status(201).json({
        success: true,
        message: 'Story created successfully.',
        story,
    });
});

// ============================================
// ADMIN: UPDATE STORY DETAILS
// ============================================

export const updateStory = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        throw badRequest('Invalid story ID.');
    }

    const existing = await findStory(db, id);

    if (!existing) {
        return res.status(404).json({
            success: false,
            message: 'Story not found.',
        });
    }

    if (existing.is_sample) {
        return res.status(409).json({
            success: false,
            message: 'Sample stories are protected from modification.',
        });
    }

    const updates = [];
    const values = [];

    if (Object.hasOwn(req.body, 'title')) {
        const title = normalizeText(
            req.body.title,
            200,
            'Story title',
            false
        );

        updates.push('title = ?');
        values.push(title);
    }

    if (Object.hasOwn(req.body, 'publisher_label')) {
        const label = normalizeText(
            req.body.publisher_label,
            100,
            'Publisher label'
        );

        updates.push('publisher_label = ?');
        values.push(label);
    }

    if (Object.hasOwn(req.body, 'expiry_hours')) {
        const hours = parseInteger(
            req.body.expiry_hours,
            'Expiry hours',
            1,
            720,
            24
        );

        updates.push('expiry_hours = ?');
        values.push(hours);

        if (existing.status === 'published' && existing.publish_at) {
            const expiryDate = new Date(existing.publish_at);
            expiryDate.setTime(
                expiryDate.getTime() + hours * 60 * 60 * 1000
            );

            updates.push('expires_at = ?');
            values.push(expiryDate);
        }
    }

    if (Object.hasOwn(req.body, 'sort_order')) {
        updates.push('sort_order = ?');
        values.push(
            parseInteger(
                req.body.sort_order,
                'Sort order',
                0,
                100000,
                0
            )
        );
    }

    if (Object.hasOwn(req.body, 'cover_media_id')) {
        const connection = await db.getConnection();

        try {
            const mediaId = await validateCoverMedia(
                connection,
                req.body.cover_media_id
            );

            updates.push('cover_media_id = ?');
            values.push(mediaId);

        } finally {
            connection.release();
        }
    }

    if (Object.hasOwn(req.body, 'link_article_id')) {
        const connection = await db.getConnection();

        try {
            const articleId = await validateArticle(
                connection,
                req.body.link_article_id
            );

            updates.push('link_article_id = ?');
            values.push(articleId);

        } finally {
            connection.release();
        }
    }

    if (!updates.length) {
        throw badRequest('No valid story fields were provided.');
    }

    updates.push('updated_at = NOW()');

    await db.query(
        `UPDATE stories
     SET ${updates.join(', ')}
     WHERE id = ?`,
        [...values, id]
    );

    await logActivity({
        userId: req.user.id,
        action: 'story.updated',
        entityType: 'story',
        entityId: id,
        meta: { fields: Object.keys(req.body) },
        ip: req.ip,
    });

    res.json({
        success: true,
        message: 'Story updated successfully.',
        story: await findStory(db, id),
    });
});

// ============================================
// ADMIN: REPLACE / REORDER STORY SLIDES
// ============================================

export const updateStorySlides = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id || !Array.isArray(req.body.slides)) {
        throw badRequest('A valid story ID and slides array are required.');
    }

    const slides = await normalizeSlides(db, req.body.slides);

    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        const [stories] = await connection.query(
            `SELECT id, is_sample
       FROM stories
       WHERE id = ?
       FOR UPDATE`,
            [id]
        );

        if (!stories.length) {
            await connection.rollback();

            return res.status(404).json({
                success: false,
                message: 'Story not found.',
            });
        }

        if (stories[0].is_sample) {
            await connection.rollback();

            return res.status(409).json({
                success: false,
                message: 'Sample story slides cannot be modified.',
            });
        }

        // Remove the current slide sequence.
        await connection.query(
            'DELETE FROM story_slides WHERE story_id = ?',
            [id]
        );

        // Insert the new sequence in the submitted order.
        await insertSlides(connection, id, slides);

        await connection.query(
            'UPDATE stories SET updated_at = NOW() WHERE id = ?',
            [id]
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
        action: 'story.slides_updated',
        entityType: 'story',
        entityId: id,
        meta: { slideCount: slides.length },
        ip: req.ip,
    });

    res.json({
        success: true,
        message: 'Story slides updated successfully.',
        story: await findStory(db, id),
    });
});

// ============================================
// ADMIN: PUBLISH STORY IMMEDIATELY
// ============================================

export const publishStory = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) throw badRequest('Invalid story ID.');

    const [rows] = await db.query(
        'SELECT id, is_sample, expiry_hours FROM stories WHERE id = ? LIMIT 1',
        [id]
    );

    if (!rows.length) {
        return res.status(404).json({
            success: false,
            message: 'Story not found.',
        });
    }

    if (rows[0].is_sample) {
        return res.status(409).json({
            success: false,
            message: 'Sample stories cannot be published or modified.',
        });
    }

    const expiryHours = Number(rows[0].expiry_hours || 24);

    await db.query(
        `UPDATE stories
     SET status = 'published',
         publish_at = NOW(),
         expires_at = DATE_ADD(NOW(), INTERVAL ${expiryHours} HOUR),
         updated_at = NOW()
     WHERE id = ?`,
        [id]
    );

    await logActivity({
        userId: req.user.id,
        action: 'story.published',
        entityType: 'story',
        entityId: id,
        ip: req.ip,
    });

    res.json({
        success: true,
        message: 'Story published successfully.',
        story: await findStory(db, id),
    });
});

// ============================================
// ADMIN: SCHEDULE STORY
// ============================================

export const scheduleStory = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);
    const publishAt = parseDate(
        req.body.publish_at,
        'Publication date'
    );

    if (!id || !publishAt) {
        throw badRequest('Story ID and publication date are required.');
    }

    if (publishAt <= new Date()) {
        throw badRequest('Scheduled publication must be in the future.');
    }

    const [rows] = await db.query(
        `SELECT id, expiry_hours, is_sample
     FROM stories
     WHERE id = ?
     LIMIT 1`,
        [id]
    );

    if (!rows.length) {
        return res.status(404).json({
            success: false,
            message: 'Story not found.',
        });
    }

    if (rows[0].is_sample) {
        return res.status(409).json({
            success: false,
            message: 'Sample stories cannot be scheduled.',
        });
    }

    const expiryDate = new Date(
        publishAt.getTime() +
        Number(rows[0].expiry_hours || 24) * 60 * 60 * 1000
    );

    await db.query(
        `UPDATE stories
     SET status = 'published',
         publish_at = ?,
         expires_at = ?,
         updated_at = NOW()
     WHERE id = ?`,
        [publishAt, expiryDate, id]
    );

    await logActivity({
        userId: req.user.id,
        action: 'story.scheduled',
        entityType: 'story',
        entityId: id,
        meta: { publishAt: publishAt.toISOString() },
        ip: req.ip,
    });

    res.json({
        success: true,
        message: 'Story scheduled successfully.',
        story: await findStory(db, id),
    });
});

// ============================================
// ADMIN: UNPUBLISH STORY
// ============================================

export const unpublishStory = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) throw badRequest('Invalid story ID.');

    const [result] = await db.query(
        `UPDATE stories
     SET status = 'draft',
         publish_at = NULL,
         expires_at = NULL,
         updated_at = NOW()
     WHERE id = ?
       AND is_sample = 0`,
        [id]
    );

    if (!result.affectedRows) {
        const [rows] = await db.query(
            'SELECT id FROM stories WHERE id = ? LIMIT 1',
            [id]
        );

        return res.status(rows.length ? 409 : 404).json({
            success: false,
            message: rows.length
                ? 'Sample stories cannot be unpublished.'
                : 'Story not found.',
        });
    }

    await logActivity({
        userId: req.user.id,
        action: 'story.unpublished',
        entityType: 'story',
        entityId: id,
        ip: req.ip,
    });

    res.json({
        success: true,
        message: 'Story moved to drafts successfully.',
    });
});

// ============================================
// ADMIN: REORDER STORIES
// ============================================

export const reorderStories = asyncHandler(async (req, res) => {
    const items = req.body.items;

    if (!Array.isArray(items) || items.length === 0 || items.length > 500) {
        throw badRequest('A valid story order array is required.');
    }

    const normalized = [];
    const seen = new Set();

    for (const item of items) {
        const id = validId(item?.id);
        const sortOrder = parseInteger(
            item?.sort_order,
            'Sort order',
            0,
            100000,
            null
        );

        if (!id || sortOrder === null || seen.has(id)) {
            throw badRequest('Story IDs and sort orders must be valid and unique.');
        }

        seen.add(id);
        normalized.push({ id, sortOrder });
    }

    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        const placeholders = normalized.map(() => '?').join(',');

        const [rows] = await connection.query(
            `SELECT id, is_sample
       FROM stories
       WHERE id IN (${placeholders})
       FOR UPDATE`,
            normalized.map((item) => item.id)
        );

        if (rows.length !== normalized.length) {
            await connection.rollback();
            throw badRequest('One or more stories do not exist.');
        }

        if (rows.some((story) => story.is_sample)) {
            await connection.rollback();
            throw badRequest('Sample stories cannot be reordered.');
        }

        for (const item of normalized) {
            await connection.query(
                `UPDATE stories
         SET sort_order = ?, updated_at = NOW()
         WHERE id = ?`,
                [item.sortOrder, item.id]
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
        action: 'story.reordered',
        entityType: 'story',
        meta: { storyCount: normalized.length },
        ip: req.ip,
    });

    res.json({
        success: true,
        message: 'Story order updated successfully.',
    });
});

// ============================================
// ADMIN: DELETE STORY
// ============================================

export const deleteStory = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) throw badRequest('Invalid story ID.');

    const [rows] = await db.query(
        `SELECT id, title, is_sample
     FROM stories
     WHERE id = ?
     LIMIT 1`,
        [id]
    );

    const story = rows[0];

    if (!story) {
        return res.status(404).json({
            success: false,
            message: 'Story not found.',
        });
    }

    if (story.is_sample) {
        return res.status(409).json({
            success: false,
            message: 'Sample stories cannot be deleted.',
        });
    }

    await db.query(
        'DELETE FROM stories WHERE id = ?',
        [id]
    );

    await logActivity({
        userId: req.user.id,
        action: 'story.deleted',
        entityType: 'story',
        entityId: id,
        meta: { title: story.title },
        ip: req.ip,
    });

    res.json({
        success: true,
        message: 'Story deleted successfully.',
    });
});

// ============================================
// PUBLIC: GET STORIES
// ============================================

export const getPublicStories = asyncHandler(async (req, res) => {
    const [rows] = await db.query(
        `SELECT
      s.id,
      s.title,
      s.publisher_label,
      s.publish_at,
      s.expires_at,
      s.sort_order,

      s.cover_media_id,
      cm.url AS cover_image_url,
      cm.thumb_url AS cover_image_thumb,

      a.title AS linked_article_title,
      a.slug AS linked_article_slug

    FROM stories s

    LEFT JOIN media cm
      ON cm.id = s.cover_media_id

    LEFT JOIN articles a
      ON a.id = s.link_article_id
      AND a.status = 'published'
      AND (a.published_at IS NULL OR a.published_at <= NOW())
      AND (
        a.category_id IS NULL
        OR EXISTS (
          SELECT 1 FROM categories c
          WHERE c.id = a.category_id AND c.is_active = 1
        )
      )

    WHERE
      s.status = 'published'
      AND (s.publish_at IS NULL OR s.publish_at <= NOW())
      AND (s.expires_at IS NULL OR s.expires_at > NOW())

    ORDER BY s.sort_order ASC, s.publish_at DESC, s.id DESC

    LIMIT 50`
    );

    const slidesByStory = await getPublicStoryRows(
        db,
        rows.map((story) => story.id)
    );

    res.json({
        success: true,
        stories: rows.map((story) => ({
            ...story,
            slides: slidesByStory.get(story.id) || [],
        })),
    });
});

// ============================================
// PUBLIC: GET ONE STORY
// ============================================

export const getPublicStory = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) throw badRequest('Invalid story ID.');

    const [rows] = await db.query(
        `SELECT
      s.id,
      s.title,
      s.publisher_label,
      s.publish_at,
      s.expires_at,
      s.sort_order,

      s.cover_media_id,
      cm.url AS cover_image_url,
      cm.thumb_url AS cover_image_thumb,

      a.title AS linked_article_title,
      a.slug AS linked_article_slug

    FROM stories s

    LEFT JOIN media cm
      ON cm.id = s.cover_media_id

    LEFT JOIN articles a
      ON a.id = s.link_article_id
      AND a.status = 'published'
      AND (a.published_at IS NULL OR a.published_at <= NOW())
      AND (
        a.category_id IS NULL
        OR EXISTS (
          SELECT 1 FROM categories c
          WHERE c.id = a.category_id AND c.is_active = 1
        )
      )

    WHERE
      s.id = ?
      AND s.status = 'published'
      AND (s.publish_at IS NULL OR s.publish_at <= NOW())
      AND (s.expires_at IS NULL OR s.expires_at > NOW())

    LIMIT 1`,
        [id]
    );

    if (!rows.length) {
        return res.status(404).json({
            success: false,
            message: 'Story not found.',
        });
    }

    const story = rows[0];

    const slidesByStory = await getPublicStoryRows(db, [id]);

    res.json({
        success: true,
        story: {
            ...story,
            slides: slidesByStory.get(id) || [],
        },
    });
});

// ============================================
// PUBLISH PERMISSION HELPER
// ============================================

async function canPublish(user) {
    if (user.role === 'super_admin') return true;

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
      SELECT permission_id, MAX(id) AS latest_id
      FROM user_permissions
      WHERE user_id = ?
      GROUP BY permission_id
    ) latest
      ON latest.permission_id = p.id

    LEFT JOIN user_permissions up
      ON up.id = latest.latest_id

    WHERE p.\`key\` = 'stories.publish'
    LIMIT 1`,
        [user.role_id, user.id]
    );

    return Boolean(rows[0]?.allowed);
}