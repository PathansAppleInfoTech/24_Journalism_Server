import db from '../config/db.js';
import { createUniqueSlug } from '../utils/slug.js';
import { logActivity } from '../services/activityService.js';


function normalizeArticleSlug(value) {
    if (typeof value !== 'string') {
        return '';
    }

    return value
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 180);
}

const asyncHandler = (fn) => (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch(next);

const validId = (value) => {
    if (value === null || value === undefined || value === '') {
        return null;
    }

    const id = Number(value);

    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const allowedStatuses = [
    'draft',
    'in_review',
    'rejected',
    'scheduled',
    'published',
    'archived',
];

const allowedBlockTypes = new Set([
    'paragraph',
    'heading',
    'subheading',
    'image',
    'quote',
    'list',
    'video',
    'embed',
    'callout',
    'divider',
]);

function parseBoolean(value) {
    if ([true, 1, '1', 'true'].includes(value)) return true;
    if ([false, 0, '0', 'false'].includes(value)) return false;
    return null;
}

function optionalText(value, maxLength, fieldName) {
    if (value === null || value === undefined) {
        return null;
    }

    if (typeof value !== 'string') {
        throw new Error(`${fieldName} must be text.`);
    }

    const text = value.trim();

    if (text.length > maxLength) {
        throw new Error(
            `${fieldName} must not exceed ${maxLength} characters.`
        );
    }

    return text || null;
}

function prepareContent(body) {
    let content;

    if (Object.hasOwn(body, 'content_blocks')) {
        const blocks = body.content_blocks;

        if (!Array.isArray(blocks) || blocks.length > 200) {
            throw new Error(
                'Content blocks must be an array containing no more than 200 blocks.'
            );
        }

        for (const block of blocks) {
            if (
                !block ||
                typeof block !== 'object' ||
                Array.isArray(block) ||
                !allowedBlockTypes.has(block.type)
            ) {
                throw new Error('Article contains an unsupported content block.');
            }

            if (
                ['image', 'video'].includes(block.type) &&
                !block.media_id &&
                !(typeof block.url === 'string' && block.url.trim()) &&
                !(typeof block.src === 'string' && block.src.trim())
            ) {
                throw new Error(
                    `${block.type} blocks require a media ID or media URL.`
                );
            }
        }

        const normalizedBlocks = blocks.map((block) => {
            const normalized = { ...block };

            if (normalized.media_id !== undefined) {
                const mediaId = validId(normalized.media_id);

                if (!mediaId) {
                    throw new Error('Content block contains an invalid media ID.');
                }

                normalized.media_id = String(mediaId);
            }

            return normalized;
        });

        content = JSON.stringify(normalizedBlocks);

    } else if (typeof body.content === 'string') {
        content = body.content;

    } else {
        throw new Error('Article content is required.');
    }

    if (Buffer.byteLength(content, 'utf8') > 2 * 1024 * 1024) {
        throw new Error('Article content must not exceed 2 MB.');
    }

    return content;
}

function parseArticleContent(article) {
    let blocks = null;

    try {
        const parsed = JSON.parse(article.content);

        if (Array.isArray(parsed)) {
            blocks = parsed;
        }
    } catch {
        // Existing HTML/text content remains supported.
    }

    return {
        ...article,
        content_blocks: blocks,
        content_format: blocks ? 'blocks' : 'html',
    };
}

async function validateCategory(categoryId) {
    if (categoryId === null) return true;

    const [rows] = await db.query(
        'SELECT id FROM categories WHERE id = ? LIMIT 1',
        [categoryId]
    );

    return rows.length > 0;
}

async function validateFeaturedImage(mediaId) {
    if (mediaId === null) return true;

    const [rows] = await db.query(
        `SELECT id
     FROM media
     WHERE id = ? AND type = 'image'
     LIMIT 1`,
        [mediaId]
    );

    return rows.length > 0;
}

async function validateBlockMedia(blocks) {
    const references = [];

    for (const block of blocks) {
        if (!block.media_id) continue;

        const id = validId(block.media_id);

        if (!id) {
            throw new Error('Article contains an invalid media ID.');
        }

        references.push({
            id,
            expectedType: block.type === 'video' ? 'video' : 'image',
        });
    }

    const ids = [...new Set(references.map((item) => item.id))];

    if (!ids.length) return;

    const placeholders = ids.map(() => '?').join(',');

    const [mediaRows] = await db.query(
        `SELECT id, type
     FROM media
     WHERE id IN (${placeholders})`,
        ids
    );

    const mediaMap = new Map(
        mediaRows.map((item) => [item.id, item.type])
    );

    for (const reference of references) {
        const actualType = mediaMap.get(reference.id);

        if (!actualType) {
            throw new Error(
                `Media item ${reference.id} does not exist.`
            );
        }

        if (actualType !== reference.expectedType) {
            throw new Error(
                `Media item ${reference.id} has an incompatible media type.`
            );
        }
    }
}

async function hasPermission(user, permissionKey) {
    if (user.role === 'super_admin') {
        return true;
    }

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

    WHERE p.\`key\` = ?
    LIMIT 1`,
        [
            user.role_id,
            user.id,
            permissionKey,
        ]
    );

    return Boolean(rows[0]?.allowed);
}

async function canEditArticle(user, article) {
    if (await hasPermission(user, 'articles.update_any')) {
        return true;
    }

    return (
        Number(article.author_id) === Number(user.id) &&
        await hasPermission(user, 'articles.update_own')
    );
}

async function findArticle(id) {
    const [rows] = await db.query(
        `SELECT
      a.*,

      c.name AS category_name,
      c.slug AS category_slug,

      author.name AS author_name,
      author.email AS author_email,

      editor.name AS editor_name,

      media.url AS featured_image_url,
      media.thumb_url AS featured_image_thumb_url

    FROM articles a

    LEFT JOIN categories c
      ON c.id = a.category_id

    LEFT JOIN users author
      ON author.id = a.author_id

    LEFT JOIN users editor
      ON editor.id = a.editor_id

    LEFT JOIN media
      ON media.id = a.featured_image_id

    WHERE a.id = ?
    LIMIT 1`,
        [id]
    );

    return rows[0] || null;
}

async function getTagsForArticle(id) {
    const [rows] = await db.query(
        `SELECT
      t.id,
      t.name,
      t.slug

    FROM article_tags at

    INNER JOIN tags t
      ON t.id = at.tag_id

    WHERE at.article_id = ?

    ORDER BY t.name ASC`,
        [id]
    );

    return rows;
}

async function getFullArticle(id) {
    const article = await findArticle(id);

    if (!article) return null;

    const tags = await getTagsForArticle(id);

    return {
        ...parseArticleContent(article),
        is_featured: Boolean(article.is_featured),
        is_breaking: Boolean(article.is_breaking),
        is_trending: Boolean(article.is_trending),
        tags,
    };
}

async function validateArticleTarget(id, req, res) {
    const article = await findArticle(id);

    if (!article) {
        res.status(404).json({
            success: false,
            message: 'Article not found.',
        });

        return null;
    }

    if (!(await canEditArticle(req.user, article))) {
        res.status(403).json({
            success: false,
            code: 'ARTICLE_EDIT_DENIED',
            message: 'You do not have permission to edit this article.',
        });

        return null;
    }

    return article;
}

async function recordArticleActivity(req, action, article, meta = {}) {
    await logActivity({
        userId: req.user.id,
        action,
        entityType: 'article',
        entityId: article.id,
        meta,
        ip: req.ip,
    });
}

// ============================================
// ADMIN: LIST ARTICLES
// ============================================

export const getArticles = asyncHandler(async (req, res) => {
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

    const categoryId = req.query.category_id
        ? validId(req.query.category_id)
        : null;

    const authorId = req.query.author_id
        ? validId(req.query.author_id)
        : null;

    // ==========================================
    // VALIDATE STATUS
    // ==========================================

    if (!['all', ...allowedStatuses].includes(status)) {
        return res.status(400).json({
            success: false,
            message: 'Invalid article status filter.',
        });
    }

    // ==========================================
    // VALIDATE CATEGORY AND AUTHOR
    // ==========================================

    if (
        (req.query.category_id && !categoryId) ||
        (req.query.author_id && !authorId)
    ) {
        return res.status(400).json({
            success: false,
            message: 'Invalid category or author filter.',
        });
    }

    // ==========================================
    // FEATURED / BREAKING / TRENDING FILTERS
    // ==========================================

    const flagFilters = [
        ['featured', 'is_featured'],
        ['breaking', 'is_breaking'],
        ['trending', 'is_trending'],
    ];

    for (const [queryKey] of flagFilters) {
        const value = req.query[queryKey];

        if (value === undefined) continue;

        const normalized = String(value).toLowerCase();

        if (!['1', '0', 'true', 'false'].includes(normalized)) {
            return res.status(400).json({
                success: false,
                message: `Invalid ${queryKey} filter.`,
            });
        }
    }

    // ==========================================
    // BUILD QUERY CONDITIONS
    // ==========================================

    const conditions = [];
    const params = [];

    // Status filter
    if (status !== 'all') {
        conditions.push('a.status = ?');
        params.push(status);
    }

    // Search filter
    if (search) {
        conditions.push(
            '(a.title LIKE ? OR a.subtitle LIKE ? OR a.excerpt LIKE ? OR a.slug LIKE ?)'
        );

        const term = `%${search}%`;
        params.push(term, term, term, term);
    }

    // Category filter
    if (categoryId) {
        conditions.push('a.category_id = ?');
        params.push(categoryId);
    }

    // Author filter
    if (authorId) {
        conditions.push('a.author_id = ?');
        params.push(authorId);
    }

    // Featured / Breaking / Trending filters
    for (const [queryKey, column] of flagFilters) {
        const value = req.query[queryKey];

        if (value === undefined) continue;

        const enabled = ['1', 'true'].includes(
            String(value).toLowerCase()
        );

        conditions.push(`a.${column} = ?`);
        params.push(enabled ? 1 : 0);
    }

    const where = conditions.length
        ? `WHERE ${conditions.join(' AND ')}`
        : '';

    // ==========================================
    // TOTAL COUNT
    // ==========================================

    const [countRows] = await db.query(
        `SELECT COUNT(*) AS total
         FROM articles a
         ${where}`,
        params
    );

    const total = Number(countRows[0]?.total || 0);
    const offset = (page - 1) * limit;

    // ==========================================
    // SORTING
    // ==========================================

    const sortOptions = {
        recent: 'a.updated_at DESC, a.id DESC',
        oldest: 'a.created_at ASC, a.id ASC',
        views: 'a.views_count DESC, a.id DESC',
        published: 'a.published_at DESC, a.id DESC',
    };

    const sort = sortOptions[req.query.sort] || sortOptions.recent;

    // ==========================================
    // FETCH ARTICLES
    // ==========================================

    const [rows] = await db.query(
        `SELECT
            a.id,
            a.title,
            a.slug,
            a.subtitle,
            a.excerpt,
            a.status,
            a.is_featured,
            a.is_breaking,
            a.is_trending,
            a.views_count,
            a.published_at,
            a.scheduled_at,
            a.review_note,
            a.created_at,
            a.updated_at,
            a.category_id,
            a.author_id,
            a.editor_id,
            a.featured_image_id,

            c.name AS category_name,
            c.slug AS category_slug,

            author.name AS author_name,
            editor.name AS editor_name,

            media.url AS featured_image_url,
            media.thumb_url AS featured_image_thumb_url,

            (
                SELECT COUNT(*)
                FROM article_tags at
                WHERE at.article_id = a.id
            ) AS tag_count

        FROM articles a

        LEFT JOIN categories c
            ON c.id = a.category_id

        LEFT JOIN users author
            ON author.id = a.author_id

        LEFT JOIN users editor
            ON editor.id = a.editor_id

        LEFT JOIN media
            ON media.id = a.featured_image_id

        ${where}

        ORDER BY ${sort}

        LIMIT ? OFFSET ?`,
        [...params, limit, offset]
    );

    // ==========================================
    // RESPONSE
    // ==========================================

    res.json({
        success: true,

        articles: rows.map((article) => ({
            ...article,
            is_featured: Boolean(article.is_featured),
            is_breaking: Boolean(article.is_breaking),
            is_trending: Boolean(article.is_trending),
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
// ADMIN: GET ARTICLE
// ============================================

export const getArticle = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid article ID.',
        });
    }

    const article = await getFullArticle(id);

    if (!article) {
        return res.status(404).json({
            success: false,
            message: 'Article not found.',
        });
    }

    res.json({
        success: true,
        article,
    });
});

// ============================================
// ADMIN: CREATE ARTICLE
// ============================================

export const createArticle = asyncHandler(async (req, res) => {
    const title = String(req.body.title || '').trim();

    if (!title || title.length > 300) {
        return res.status(400).json({
            success: false,
            message: 'Article headline is required and must not exceed 300 characters.',
        });
    }

    let content;

    try {
        content = prepareContent(req.body);

        if (Object.hasOwn(req.body, 'content_blocks')) {
            await validateBlockMedia(req.body.content_blocks);
        }

    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message,
        });
    }

    const categoryId = req.body.category_id
        ? validId(req.body.category_id)
        : null;

    if (req.body.category_id && !categoryId) {
        return res.status(400).json({
            success: false,
            message: 'Invalid category ID.',
        });
    }

    if (!(await validateCategory(categoryId))) {
        return res.status(400).json({
            success: false,
            message: 'Selected category does not exist.',
        });
    }

    const featuredImageId = req.body.featured_image_id
        ? validId(req.body.featured_image_id)
        : null;

    if (req.body.featured_image_id && !featuredImageId) {
        return res.status(400).json({
            success: false,
            message: 'Invalid featured image ID.',
        });
    }

    if (!(await validateFeaturedImage(featuredImageId))) {
        return res.status(400).json({
            success: false,
            message: 'Selected featured image is invalid.',
        });
    }

    let flags;

    try {
        flags = {
            is_featured: req.body.is_featured === undefined
                ? false
                : parseBoolean(req.body.is_featured),
            is_breaking: req.body.is_breaking === undefined
                ? false
                : parseBoolean(req.body.is_breaking),
            is_trending: req.body.is_trending === undefined
                ? false
                : parseBoolean(req.body.is_trending),
        };

        if (
            Object.values(flags).some(Boolean) &&
            !(await hasPermission(req.user, 'articles.publish'))
        ) {
            return res.status(403).json({
                success: false,
                message: 'You do not have permission to set publishing features.',
            });
        }
        if (Object.values(flags).some((value) => value === null)) {
            throw new Error('Invalid article feature settings.');
        }

    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message,
        });
    }

    let subtitle;
    let excerpt;
    let imageCaption;
    let imageCredit;
    let seoTitle;
    let metaDescription;
    let canonicalUrl;

    try {
        subtitle = optionalText(req.body.subtitle, 400, 'Subtitle');
        excerpt = optionalText(req.body.excerpt, 10000, 'Excerpt');
        imageCaption = optionalText(req.body.image_caption, 300, 'Image caption');
        imageCredit = optionalText(req.body.image_credit, 200, 'Image credit');
        seoTitle = optionalText(req.body.seo_title, 200, 'SEO title');
        metaDescription = optionalText(req.body.meta_description, 320, 'Meta description');
        canonicalUrl = optionalText(req.body.canonical_url, 400, 'Canonical URL');

    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message,
        });
    }

    const rawSlug =
        typeof req.body.slug === 'string' && req.body.slug.trim()
            ? req.body.slug
            : title;

    const slugSource = normalizeArticleSlug(rawSlug);

    if (!slugSource) {
        return res.status(400).json({
            success: false,
            message: 'Please enter a valid English or Manglish URL slug for this article.',
        });
    }

    const slug = await createUniqueSlug(
        db,
        'articles',
        slugSource
    );
    const [result] = await db.query(
        `INSERT INTO articles (
      title,
      slug,
      subtitle,
      excerpt,
      content,
      status,
      image_caption,
      image_credit,
      is_featured,
      is_breaking,
      is_trending,
      seo_title,
      meta_description,
      canonical_url,
      published_at,
      scheduled_at,
      review_note,
      views_count,
      is_sample,
      created_at,
      updated_at,
      category_id,
      author_id,
      editor_id,
      featured_image_id
    )
    VALUES (
      ?, ?, ?, ?, ?, 'draft', ?, ?,
      ?, ?, ?, ?, ?, ?, NULL, NULL,
      NULL, 0, 0, NOW(), NOW(), ?, ?, NULL, ?
    )`,
        [
            title,
            slug,
            subtitle,
            excerpt,
            content,
            imageCaption,
            imageCredit,
            flags.is_featured ? 1 : 0,
            flags.is_breaking ? 1 : 0,
            flags.is_trending ? 1 : 0,
            seoTitle,
            metaDescription,
            canonicalUrl,
            categoryId,
            req.user.id,
            featuredImageId,
        ]
    );

    const article = await getFullArticle(result.insertId);

    await recordArticleActivity(
        req,
        'article.created',
        article,
        { title, slug }
    );

    res.status(201).json({
        success: true,
        message: 'Article draft created successfully.',
        article,
    });
});

// ============================================
// ADMIN: UPDATE ARTICLE
// ============================================

export const updateArticle = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid article ID.',
        });
    }

    const article = await validateArticleTarget(id, req, res);

    if (!article) return;

    // Require publishing permission only when enabling a feature that is
    // currently disabled. Existing enabled features can remain unchanged.
    const publishingFeatureFields = [
        'is_featured',
        'is_breaking',
        'is_trending',
    ];

    const enablesNewPublishingFeature = publishingFeatureFields.some(
        (field) =>
            Object.hasOwn(req.body, field) &&
            parseBoolean(req.body[field]) === true &&
            parseBoolean(article[field]) !== true
    );

    if (
        enablesNewPublishingFeature &&
        !(await hasPermission(req.user, 'articles.publish'))
    ) {
        return res.status(403).json({
            success: false,
            message: 'You do not have permission to enable publishing features.',
        });
    }

    // Draft, in-review, rejected, scheduled, published and archived articles
    // can be edited by a user who passes validateArticleTarget().

    const updates = [];
    const values = [];

    const textFields = {
        title: 300,
        subtitle: 400,
        excerpt: 10000,
        image_caption: 300,
        image_credit: 200,
        seo_title: 200,
        meta_description: 320,
        canonical_url: 400,
    };

    try {
        for (const [field, maxLength] of Object.entries(textFields)) {
            if (Object.hasOwn(req.body, field)) {
                const value = field === 'title'
                    ? String(req.body[field] || '').trim()
                    : optionalText(req.body[field], maxLength, field);

                if (field === 'title' && (!value || value.length > 300)) {
                    throw new Error('Article headline is required and must not exceed 300 characters.');
                }

                updates.push(`${field} = ?`);
                values.push(value);
            }
        }

        if (Object.hasOwn(req.body, 'slug')) {
            const slugSource = normalizeArticleSlug(req.body.slug);

            if (!slugSource) {
                throw new Error(
                    'Please enter a valid English or Manglish URL slug.'
                );
            }

            const slug = await createUniqueSlug(
                db,
                'articles',
                slugSource,
                id
            );

            updates.push('slug = ?');
            values.push(slug);
        }

        if (
            Object.hasOwn(req.body, 'content_blocks') ||
            Object.hasOwn(req.body, 'content')
        ) {
            const content = prepareContent(req.body);

            if (Object.hasOwn(req.body, 'content_blocks')) {
                await validateBlockMedia(req.body.content_blocks);
            }

            updates.push('content = ?');
            values.push(content);
        }

        if (Object.hasOwn(req.body, 'category_id')) {
            const categoryId = req.body.category_id === null
                ? null
                : validId(req.body.category_id);

            if (req.body.category_id !== null && !categoryId) {
                throw new Error('Invalid category ID.');
            }

            if (!(await validateCategory(categoryId))) {
                throw new Error('Selected category does not exist.');
            }

            updates.push('category_id = ?');
            values.push(categoryId);
        }

        if (Object.hasOwn(req.body, 'featured_image_id')) {
            const imageId = req.body.featured_image_id === null
                ? null
                : validId(req.body.featured_image_id);

            if (req.body.featured_image_id !== null && !imageId) {
                throw new Error('Invalid featured image ID.');
            }

            if (!(await validateFeaturedImage(imageId))) {
                throw new Error('Selected featured image is invalid.');
            }

            updates.push('featured_image_id = ?');
            values.push(imageId);
        }

        for (const field of [
            'is_featured',
            'is_breaking',
            'is_trending',
        ]) {
            if (Object.hasOwn(req.body, field)) {
                const value = parseBoolean(req.body[field]);

                if (value === null) {
                    throw new Error(`Invalid value for ${field}.`);
                }

                updates.push(`${field} = ?`);
                values.push(value ? 1 : 0);
            }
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
            message: 'No article fields were provided.',
        });
    }

    updates.push('updated_at = NOW()');

    await db.query(
        `UPDATE articles
     SET ${updates.join(', ')}
     WHERE id = ?`,
        [...values, id]
    );

    const updated = await getFullArticle(id);

    await recordArticleActivity(
        req,
        'article.updated',
        updated,
        { fields: Object.keys(req.body) }
    );

    res.json({
        success: true,
        message: 'Article updated successfully.',
        article: updated,
    });
});

// ============================================
// SUBMIT ARTICLE FOR EDITORIAL REVIEW
// ============================================

export const submitArticleForReview = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid article ID.',
        });
    }

    const article = await validateArticleTarget(id, req, res);

    if (!article) return;

    if (!['draft', 'rejected', 'archived'].includes(article.status)) {
        return res.status(409).json({
            success: false,
            message: 'Only draft, rejected or archived articles can be submitted for review.',
        });
    }

    await db.query(
        `UPDATE articles
     SET status = 'in_review',
         review_note = NULL,
         updated_at = NOW()
     WHERE id = ?`,
        [id]
    );

    const updated = await getFullArticle(id);

    await recordArticleActivity(
        req,
        'article.submitted_for_review',
        updated
    );

    res.json({
        success: true,
        message: 'Article submitted for editorial review.',
        article: updated,
    });
});

// ============================================
// EDITORIAL REVIEW: APPROVE OR REJECT
// ============================================

export const reviewArticle = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);
    const decision = String(req.body.decision || '').trim();
    let reviewNote;

    try {
        reviewNote = optionalText(
            req.body.review_note,
            500,
            'Review note'
        );
    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message,
        });
    }

    if (!id || !['approve', 'reject'].includes(decision)) {
        return res.status(400).json({
            success: false,
            message: 'Provide a valid article ID and approve/reject decision.',
        });
    }

    const article = await findArticle(id);

    if (!article) {
        return res.status(404).json({
            success: false,
            message: 'Article not found.',
        });
    }

    if (article.status !== 'in_review') {
        return res.status(409).json({
            success: false,
            message: 'Only articles in review can be approved or rejected.',
        });
    }

    if (decision === 'approve') {
        if (!(await hasPermission(req.user, 'articles.publish'))) {
            return res.status(403).json({
                success: false,
                message: 'You do not have permission to publish articles.',
            });
        }

        await db.query(
            `UPDATE articles
       SET status = 'published',
           published_at = NOW(),
           scheduled_at = NULL,
           editor_id = ?,
           review_note = NULL,
           updated_at = NOW()
       WHERE id = ?`,
            [req.user.id, id]
        );

    } else {
        if (!reviewNote) {
            return res.status(400).json({
                success: false,
                message: 'Please provide a reason for rejecting this article.',
            });
        }

        await db.query(
            `UPDATE articles
       SET status = 'rejected',
           editor_id = ?,
           review_note = ?,
           updated_at = NOW()
       WHERE id = ?`,
            [req.user.id, reviewNote, id]
        );
    }

    const updated = await getFullArticle(id);

    await recordArticleActivity(
        req,
        decision === 'approve'
            ? 'article.approved_and_published'
            : 'article.rejected',
        updated,
        { reviewNote }
    );

    res.json({
        success: true,
        message: decision === 'approve'
            ? 'Article approved and published successfully.'
            : 'Article rejected. The reporter can revise and resubmit it.',
        article: updated,
    });
});

// ============================================
// PUBLISH ARTICLE IMMEDIATELY
// ============================================

export const publishArticle = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid article ID.',
        });
    }

    const article = await findArticle(id);

    if (!article) {
        return res.status(404).json({
            success: false,
            message: 'Article not found.',
        });
    }

    if (article.status === 'published') {
        return res.status(409).json({
            success: false,
            message: 'This article is already published.',
        });
    }

    await db.query(
        `UPDATE articles
     SET status = 'published',
         published_at = NOW(),
         scheduled_at = NULL,
         editor_id = ?,
         review_note = NULL,
         updated_at = NOW()
     WHERE id = ?`,
        [req.user.id, id]
    );

    const updated = await getFullArticle(id);

    await recordArticleActivity(
        req,
        'article.published',
        updated
    );

    res.json({
        success: true,
        message: 'Article published successfully.',
        article: updated,
    });
});

// ============================================
// SCHEDULE ARTICLE
// ============================================

export const scheduleArticle = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);
    const scheduledAt = req.body.scheduled_at;

    if (!id || typeof scheduledAt !== 'string') {
        return res.status(400).json({
            success: false,
            message: 'Article ID and scheduled_at are required.',
        });
    }

    const date = new Date(scheduledAt);

    if (Number.isNaN(date.getTime()) || date <= new Date()) {
        return res.status(400).json({
            success: false,
            message: 'Select a valid future publication date and time.',
        });
    }

    const article = await findArticle(id);

    if (!article) {
        return res.status(404).json({
            success: false,
            message: 'Article not found.',
        });
    }

    if (article.status === 'published') {
        return res.status(409).json({
            success: false,
            message: 'This article cannot be scheduled in its current status.',
        });
    }

    if (!['draft', 'rejected', 'archived'].includes(article.status)) {
        return res.status(409).json({
            success: false,
            message: 'Only draft, rejected or archived articles can be scheduled.',
        });
    }

    await db.query(
        `UPDATE articles
     SET status = 'scheduled',
         scheduled_at = ?,
         published_at = NULL,
         editor_id = ?,
         review_note = NULL,
         updated_at = NOW()
     WHERE id = ?`,
        [date, req.user.id, id]
    );

    const updated = await getFullArticle(id);

    await recordArticleActivity(
        req,
        'article.scheduled',
        updated,
        { scheduledAt: date.toISOString() }
    );

    res.json({
        success: true,
        message: 'Article scheduled successfully.',
        article: updated,
    });
});

// ============================================
// ARCHIVE ARTICLE
// ============================================

export const archiveArticle = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid article ID.',
        });
    }

    const article = await findArticle(id);

    if (!article) {
        return res.status(404).json({
            success: false,
            message: 'Article not found.',
        });
    }

    if (article.status === 'archived') {
        return res.status(409).json({
            success: false,
            message: 'Article is already archived.',
        });
    }

    await db.query(
        `UPDATE articles
     SET status = 'archived',
         scheduled_at = NULL,
         updated_at = NOW()
     WHERE id = ?`,
        [id]
    );

    const updated = await getFullArticle(id);

    await recordArticleActivity(
        req,
        'article.archived',
        updated
    );

    res.json({
        success: true,
        message: 'Article archived successfully.',
        article: updated,
    });
});

// ============================================
// PUBLIC: ARTICLE LIST
// ============================================

export const getPublicArticles = asyncHandler(async (req, res) => {
    const page = Math.max(
        1,
        Number.parseInt(req.query.page, 10) || 1
    );

    const limit = Math.min(
        50,
        Math.max(1, Number.parseInt(req.query.limit, 10) || 20)
    );

    const search = String(req.query.q || '').trim();
    const category = String(req.query.category || '').trim();

    const conditions = [
        `a.status = 'published'`,
        `(a.published_at IS NULL OR a.published_at <= NOW())`,
        `(c.id IS NULL OR c.is_active = 1)`,
    ];

    const params = [];

    if (search) {
        conditions.push(
            `(a.title LIKE ? OR a.subtitle LIKE ? OR a.excerpt LIKE ?)`
        );

        const term = `%${search}%`;
        params.push(term, term, term);
    }

    if (category) {
        conditions.push('c.slug = ?');
        params.push(category);
    }

    for (const flag of ['featured', 'breaking', 'trending']) {
        if (req.query[flag] === 'true') {
            const column = {
                featured: 'is_featured',
                breaking: 'is_breaking',
                trending: 'is_trending',
            }[flag];

            conditions.push(`a.${column} = 1`);
        }
    }

    const where = `WHERE ${conditions.join(' AND ')}`;

    const [countRows] = await db.query(
        `SELECT COUNT(*) AS total
     FROM articles a
     LEFT JOIN categories c ON c.id = a.category_id
     ${where}`,
        params
    );

    const total = Number(countRows[0]?.total || 0);
    const offset = (page - 1) * limit;

    const sortOptions = {
        recent: 'a.published_at DESC, a.id DESC',
        popular: 'a.views_count DESC, a.published_at DESC',
    };

    const sort = sortOptions[req.query.sort] || sortOptions.recent;

    const [rows] = await db.query(
        `SELECT
      a.id,
      a.title,
      a.slug,
      a.subtitle,
      a.excerpt,
      a.status,
      a.is_featured,
      a.is_breaking,
      a.is_trending,
      a.published_at,
      a.views_count,

      c.name AS category,
      c.slug AS category_slug,

      u.name AS author,

      m.url AS featured_image,
      m.thumb_url AS featured_image_thumb,
      a.image_caption,
      a.image_credit

    FROM articles a

    INNER JOIN categories c
      ON c.id = a.category_id

    LEFT JOIN users u
      ON u.id = a.author_id

    LEFT JOIN media m
      ON m.id = a.featured_image_id

    ${where}

    ORDER BY ${sort}

    LIMIT ? OFFSET ?`,
        [...params, limit, offset]
    );

    // Fetch tags for all articles on the current page.
    const articleIds = rows
        .map((article) => Number(article.id))
        .filter((id) => Number.isSafeInteger(id) && id > 0);

    const tagsByArticle = new Map();

    if (articleIds.length) {
        const placeholders = articleIds.map(() => '?').join(',');

        const [articleTagRows] = await db.query(
            `SELECT
       at.article_id,
       t.id,
       t.name,
       t.slug

     FROM article_tags at

     INNER JOIN tags t
       ON t.id = at.tag_id

     WHERE at.article_id IN (${placeholders})

     ORDER BY t.name ASC`,
            articleIds
        );

        for (const tag of articleTagRows) {
            const articleId = Number(tag.article_id);

            if (!tagsByArticle.has(articleId)) {
                tagsByArticle.set(articleId, []);
            }

            tagsByArticle.get(articleId).push({
                id: tag.id,
                name: tag.name,
                slug: tag.slug,
            });
        }
    }
    res.json({
        success: true,
        items: rows.map((article) => ({
            ...article,

            tags: tagsByArticle.get(Number(article.id)) || [],

            is_featured: Boolean(article.is_featured),
            is_breaking: Boolean(article.is_breaking),
            is_trending: Boolean(article.is_trending),
        })),
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
    });
});

// ============================================
// PUBLIC: GET ARTICLE BY SLUG
// ============================================

export const getPublicArticle = asyncHandler(async (req, res) => {
    const slug = String(req.params.slug || '').trim();

    if (!slug) {
        return res.status(400).json({
            success: false,
            message: 'Article slug is required.',
        });
    }

    const [existing] = await db.query(
        `
        SELECT a.id
        FROM articles a
        WHERE a.slug = ?
          AND a.status = 'published'
          AND (
            a.published_at IS NULL
            OR a.published_at <= NOW()
          )
          AND (
            a.category_id IS NULL
            OR EXISTS (
                SELECT 1
                FROM categories c
                WHERE c.id = a.category_id
                  AND c.is_active = 1
            )
          )
        LIMIT 1
        `,
        [slug]
    );

    if (!existing.length) {
        return res.status(404).json({
            success: false,
            message: 'Article not found.',
        });
    }

    // Fetch article without incrementing views_count.
    // View counting is handled exclusively by
    // the article analytics POST endpoint.

    const article = await findArticle(existing[0].id);

    if (!article) {
        return res.status(404).json({
            success: false,
            message: 'Article not found.',
        });
    }

    const tags = await getTagsForArticle(article.id);

    return res.json({
        success: true,
        article: {
            ...parseArticleContent(article),
            is_featured: Boolean(article.is_featured),
            is_breaking: Boolean(article.is_breaking),
            is_trending: Boolean(article.is_trending),
            views_count: Number(article.views_count),
            tags,
        },
    });
});