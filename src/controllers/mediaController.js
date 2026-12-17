import db from '../config/db.js';
import sharp from 'sharp';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { open, unlink } from 'node:fs/promises';


import { logActivity } from '../services/activityService.js';
import { THUMB_DIR, UPLOAD_DIR } from '../config/uploadPaths.js';

const asyncHandler = (fn) => (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch(next);

const validId = (value) => {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const IMAGE_MAX_SIZE = 15 * 1024 * 1024;
const VIDEO_MAX_SIZE = 50 * 1024 * 1024;

const MIME_TYPES = {
    'image/jpeg': { type: 'image', format: 'jpeg' },
    'image/png': { type: 'image', format: 'png' },
    'image/webp': { type: 'image', format: 'webp' },
    'image/gif': { type: 'image', format: 'gif' },
    'video/mp4': { type: 'video', format: 'mp4' },
    'video/webm': { type: 'video', format: 'webm' },
};

function normalizeFolder(value) {
    const folder = String(value || 'general')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '');

    if (!folder || folder.length > 60) {
        return null;
    }

    return folder;
}

function sanitizeOriginalName(value) {
    return path.basename(
        String(value || 'upload').replace(/\\/g, '/')
    )
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .slice(0, 255);
}

function safeFilePath(directory, filename) {
    const safeName = path.basename(String(filename || ''));

    if (!safeName || safeName !== filename) {
        throw new Error('Invalid stored filename.');
    }

    return path.join(directory, safeName);
}

async function readFileSignature(filePath) {
    const handle = await open(filePath, 'r');

    try {
        const buffer = Buffer.alloc(16);
        const { bytesRead } = await handle.read(buffer, 0, 16, 0);

        return buffer.subarray(0, bytesRead);
    } finally {
        await handle.close();
    }
}

function verifySignature(signature, format) {
    switch (format) {
        case 'jpeg':
            return (
                signature.length >= 3 &&
                signature[0] === 0xff &&
                signature[1] === 0xd8 &&
                signature[2] === 0xff
            );

        case 'png':
            return signature.length >= 8 &&
                signature.subarray(0, 8).equals(
                    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
                );

        case 'webp':
            return (
                signature.length >= 12 &&
                signature.toString('ascii', 0, 4) === 'RIFF' &&
                signature.toString('ascii', 8, 12) === 'WEBP'
            );

        case 'gif':
            return (
                signature.toString('ascii', 0, 6) === 'GIF87a' ||
                signature.toString('ascii', 0, 6) === 'GIF89a'
            );

        case 'mp4':
            return (
                signature.length >= 12 &&
                signature.toString('ascii', 4, 8) === 'ftyp'
            );

        case 'webm':
            return (
                signature.length >= 4 &&
                signature.subarray(0, 4).equals(
                    Buffer.from([0x1a, 0x45, 0xdf, 0xa3])
                )
            );

        default:
            return false;
    }
}

async function removeFile(filePath) {
    try {
        await unlink(filePath);
    } catch (error) {
        if (error.code !== 'ENOENT') {
            throw error;
        }
    }
}

async function cleanupUploads(files, thumbnails = []) {
    const paths = [
        ...files.map((file) => file.path),
        ...thumbnails,
    ].filter(Boolean);

    await Promise.allSettled(
        paths.map((filePath) => removeFile(filePath))
    );
}

async function validateUploadedFile(file) {
    const mime = MIME_TYPES[file.mimetype];

    if (!mime) {
        throw new Error(`Unsupported file format: ${file.originalname}`);
    }

    const maxSize = mime.type === 'image'
        ? IMAGE_MAX_SIZE
        : VIDEO_MAX_SIZE;

    if (file.size > maxSize) {
        throw new Error(
            `${file.originalname} exceeds the ${mime.type === 'image' ? '15 MB image' : '50 MB video'} limit.`
        );
    }

    const signature = await readFileSignature(file.path);

    if (!verifySignature(signature, mime.format)) {
        throw new Error(
            `${file.originalname} is not a valid ${mime.format.toUpperCase()} file.`
        );
    }

    const extension = path.extname(file.filename);
    let width = null;
    let height = null;
    let thumbnailFilename = null;
    let thumbnailUrl = null;
    let thumbnailPath = null;

    if (mime.type === 'image') {
        const metadata = await sharp(file.path, {
            limitInputPixels: 40_000_000,
        }).metadata();

        if (metadata.format !== mime.format) {
            throw new Error(
                `${file.originalname} has an invalid image encoding.`
            );
        }

        width = metadata.width || null;
        height = metadata.height || null;

        const thumbBaseName = randomUUID();
        thumbnailFilename = `${thumbBaseName}.webp`;

        thumbnailPath = safeFilePath(
            THUMB_DIR,
            thumbnailFilename
        );

        await sharp(file.path, {
            limitInputPixels: 40_000_000,
        })
            .rotate()
            .resize({
                width: 640,
                height: 640,
                fit: 'inside',
                withoutEnlargement: true,
            })
            .webp({ quality: 78 })
            .toFile(thumbnailPath);

        thumbnailUrl = `/uploads/thumbs/${thumbnailFilename}`;
    }

    return {
        filename: file.filename,
        originalName: sanitizeOriginalName(file.originalname),
        mimeType: file.mimetype,
        type: mime.type,
        size: file.size,
        url: `/uploads/${file.filename}`,
        thumbUrl: thumbnailUrl,
        thumbnailPath,
        width,
        height,
        extension,
    };
}

// ============================================
// GET MEDIA LIBRARY
// ============================================

export const getMedia = asyncHandler(async (req, res) => {
    const page = Math.max(
        1,
        Number.parseInt(req.query.page, 10) || 1
    );

    const limit = Math.min(
        100,
        Math.max(1, Number.parseInt(req.query.limit, 10) || 24)
    );

    const search = String(req.query.search || '').trim();
    const type = String(req.query.type || 'all');
    const folder = String(req.query.folder || '').trim();

    if (!['all', 'image', 'video'].includes(type)) {
        return res.status(400).json({
            success: false,
            message: 'Invalid media type filter.',
        });
    }

    const conditions = [];
    const params = [];

    if (search) {
        conditions.push(
            `(m.original_name LIKE ?
        OR m.filename LIKE ?
        OR m.alt_text LIKE ?)`
        );

        const term = `%${search}%`;
        params.push(term, term, term);
    }

    if (type !== 'all') {
        conditions.push('m.type = ?');
        params.push(type);
    }

    if (folder) {
        const normalizedFolder = normalizeFolder(folder);

        if (!normalizedFolder) {
            return res.status(400).json({
                success: false,
                message: 'Invalid folder filter.',
            });
        }

        conditions.push('m.folder = ?');
        params.push(normalizedFolder);
    }

    const where = conditions.length
        ? `WHERE ${conditions.join(' AND ')}`
        : '';

    const [countRows] = await db.query(
        `SELECT COUNT(*) AS total
     FROM media m
     ${where}`,
        params
    );

    const total = Number(countRows[0]?.total || 0);
    const offset = (page - 1) * limit;

    const [rows] = await db.query(
        `SELECT
      m.id,
      m.filename,
      m.original_name,
      m.mime_type,
      m.size,
      m.type,
      m.url,
      m.thumb_url,
      m.alt_text,
      m.width,
      m.height,
      m.folder,
      m.uploaded_by,
      m.is_sample,
      m.created_at,
      u.name AS uploader_name

    FROM media m

    LEFT JOIN users u
      ON u.id = m.uploaded_by

    ${where}

    ORDER BY m.created_at DESC, m.id DESC

    LIMIT ? OFFSET ?`,
        [...params, limit, offset]
    );

    res.json({
        success: true,
        media: rows,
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
// GET MEDIA FOLDERS
// ============================================

export const getMediaFolders = asyncHandler(async (req, res) => {
    const [rows] = await db.query(
        `SELECT
      folder,
      COUNT(*) AS total,
      SUM(type = 'image') AS images,
      SUM(type = 'video') AS videos

    FROM media

    GROUP BY folder

    ORDER BY folder ASC`
    );

    res.json({
        success: true,
        folders: rows,
    });
});

// ============================================
// GET SINGLE MEDIA ITEM
// ============================================

export const getMediaItem = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid media ID.',
        });
    }

    const [rows] = await db.query(
        `SELECT
      m.*,
      u.name AS uploader_name

    FROM media m

    LEFT JOIN users u
      ON u.id = m.uploaded_by

    WHERE m.id = ?

    LIMIT 1`,
        [id]
    );

    if (!rows.length) {
        return res.status(404).json({
            success: false,
            message: 'Media not found.',
        });
    }

    res.json({
        success: true,
        media: rows[0],
    });
});

// ============================================
// UPLOAD MEDIA — SINGLE OR MULTIPLE
// ============================================

export const uploadMedia = asyncHandler(async (req, res) => {
    const files = req.files || [];

    if (!files.length) {
        return res.status(400).json({
            success: false,
            message: 'Please select at least one file.',
        });
    }

    const folder = normalizeFolder(req.body.folder);

    if (!folder) {
        await cleanupUploads(files);

        return res.status(400).json({
            success: false,
            message: 'Invalid folder name. Use up to 60 letters, numbers, hyphens or underscores.',
        });
    }

    const altText = String(req.body.alt_text || '').trim();

    if (altText.length > 255) {
        await cleanupUploads(files);

        return res.status(400).json({
            success: false,
            message: 'Alternative text must not exceed 255 characters.',
        });
    }

    const validatedFiles = [];
    const thumbnailPaths = [];

    try {

        for (const file of files) {
            try {
                const item = await validateUploadedFile(file);

                validatedFiles.push(item);

                if (item.thumbnailPath) {
                    thumbnailPaths.push(item.thumbnailPath);
                }
            } catch (error) {
                error.status = 400;
                throw error;
            }
        }

        const connection = await db.getConnection();
        const inserted = [];

        try {
            await connection.beginTransaction();

            for (const item of validatedFiles) {
                const [result] = await connection.query(
                    `INSERT INTO media (
            filename,
            original_name,
            mime_type,
            size,
            type,
            url,
            thumb_url,
            alt_text,
            width,
            height,
            folder,
            uploaded_by,
            is_sample,
            created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NOW())`,
                    [
                        item.filename,
                        item.originalName,
                        item.mimeType,
                        item.size,
                        item.type,
                        item.url,
                        item.thumbUrl,
                        altText || null,
                        item.width,
                        item.height,
                        folder,
                        req.user.id,
                    ]
                );

                inserted.push({
                    id: result.insertId,
                    filename: item.filename,
                    original_name: item.originalName,
                    mime_type: item.mimeType,
                    size: item.size,
                    type: item.type,
                    url: item.url,
                    thumb_url: item.thumbUrl,
                    alt_text: altText || null,
                    width: item.width,
                    height: item.height,
                    folder,
                });
            }

            await connection.commit();

        } catch (error) {
            await connection.rollback();
            if (error.status === 400) {
                return res.status(400).json({
                    success: false,
                    message: error.message || 'Invalid media file.',
                });
            }
            throw error;

        } finally {
            connection.release();
        }

        await logActivity({
            userId: req.user.id,
            action: 'media.uploaded',
            entityType: 'media',
            meta: {
                count: inserted.length,
                folder,
                mediaIds: inserted.map((item) => item.id),
            },
            ip: req.ip,
        });

        return res.status(201).json({
            success: true,
            message: `${inserted.length} file(s) uploaded successfully.`,
            media: inserted,
        });

    } catch (error) {
        await cleanupUploads(files, thumbnailPaths);

        if (
            error.code === 'ER_DATA_TOO_LONG' ||
            error.code === 'ER_NO_DEFAULT_FOR_FIELD'
        ) {
            return res.status(400).json({
                success: false,
                message: 'Media metadata exceeds the database limits.',
            });
        }

        if (error.message?.includes('Input buffer') ||
            error.message?.includes('unsupported image')) {
            return res.status(400).json({
                success: false,
                message: 'One or more image files are corrupt or unsupported.',
            });
        }

        throw error;
    }
});

// ============================================
// UPDATE MEDIA METADATA
// ============================================

export const updateMedia = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid media ID.',
        });
    }

    const [existing] = await db.query(
        'SELECT id FROM media WHERE id = ? LIMIT 1',
        [id]
    );

    if (!existing.length) {
        return res.status(404).json({
            success: false,
            message: 'Media not found.',
        });
    }

    const updates = [];
    const values = [];

    if (Object.hasOwn(req.body, 'alt_text')) {
        const altText = req.body.alt_text === null
            ? null
            : String(req.body.alt_text).trim();

        if (altText !== null && altText.length > 255) {
            return res.status(400).json({
                success: false,
                message: 'Alternative text must not exceed 255 characters.',
            });
        }

        updates.push('alt_text = ?');
        values.push(altText || null);
    }

    if (Object.hasOwn(req.body, 'folder')) {
        const folder = normalizeFolder(req.body.folder);

        if (!folder) {
            return res.status(400).json({
                success: false,
                message: 'Invalid folder name.',
            });
        }

        updates.push('folder = ?');
        values.push(folder);
    }

    if (!updates.length) {
        return res.status(400).json({
            success: false,
            message: 'No media metadata fields were provided.',
        });
    }

    await db.query(
        `UPDATE media
     SET ${updates.join(', ')}
     WHERE id = ?`,
        [...values, id]
    );

    await logActivity({
        userId: req.user.id,
        action: 'media.updated',
        entityType: 'media',
        entityId: id,
        meta: { fields: Object.keys(req.body) },
        ip: req.ip,
    });

    const [rows] = await db.query(
        'SELECT * FROM media WHERE id = ? LIMIT 1',
        [id]
    );

    res.json({
        success: true,
        message: 'Media information updated successfully.',
        media: rows[0],
    });
});

// ============================================
// FIND DATABASE REFERENCES TO A MEDIA ITEM
// ============================================

async function findMediaReferences(connection, mediaId) {
    const [columns] = await connection.query(
        `SELECT
    TABLE_NAME,
    COLUMN_NAME

  FROM INFORMATION_SCHEMA.COLUMNS

  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME <> 'media'
    AND (
      COLUMN_NAME LIKE '%media_id'
      OR COLUMN_NAME IN (
        'featured_image_id',
        'media_id'
      )
    )`
    );

    const references = [];

    for (const column of columns) {
        const table = column.TABLE_NAME;
        const field = column.COLUMN_NAME;

        // Metadata-derived identifiers are validated before interpolation.
        if (
            !/^[a-zA-Z0-9_]+$/.test(table) ||
            !/^[a-zA-Z0-9_]+$/.test(field)
        ) {
            continue;
        }

        const [rows] = await connection.query(
            `SELECT COUNT(*) AS total
       FROM \`${table}\`
       WHERE \`${field}\` = ?`,
            [mediaId]
        );

        const count = Number(rows[0]?.total || 0);

        if (count > 0) {
            references.push({
                table,
                column: field,
                count,
            });
        }
    }
    // Check structured article content for media IDs.
    const [articleContentReferences] = await connection.query(
        `SELECT COUNT(*) AS total
   FROM articles
   WHERE content LIKE ?`,
        [`%"media_id":"${mediaId}"%`]
    );

    const articleContentCount = Number(
        articleContentReferences[0]?.total || 0
    );

    if (articleContentCount > 0) {
        references.push({
            table: 'articles',
            column: 'content.media_id',
            count: articleContentCount,
        });
    }
    return references;
}

// ============================================
// DELETE MEDIA SAFELY
// ============================================

export const deleteMedia = asyncHandler(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
        return res.status(400).json({
            success: false,
            message: 'Invalid media ID.',
        });
    }

    const connection = await db.getConnection();
    let mediaItem;

    try {
        await connection.beginTransaction();

        const [rows] = await connection.query(
            `SELECT *
       FROM media
       WHERE id = ?
       FOR UPDATE`,
            [id]
        );

        mediaItem = rows[0];

        if (!mediaItem) {
            await connection.rollback();

            return res.status(404).json({
                success: false,
                message: 'Media not found.',
            });
        }

        if (mediaItem.is_sample) {
            await connection.rollback();

            return res.status(409).json({
                success: false,
                code: 'SAMPLE_MEDIA_PROTECTED',
                message: 'Sample media cannot be deleted.',
            });
        }

        const references = await findMediaReferences(
            connection,
            id
        );

        if (references.length) {
            await connection.rollback();

            return res.status(409).json({
                success: false,
                code: 'MEDIA_IN_USE',
                message: 'This media file is currently used by other records. Remove those references before deleting it.',
                references,
            });
        }

        await connection.query(
            'DELETE FROM media WHERE id = ?',
            [id]
        );

        await connection.commit();

    } catch (error) {
        await connection.rollback();
        throw error;

    } finally {
        connection.release();
    }

    const filePaths = [
        safeFilePath(UPLOAD_DIR, mediaItem.filename),
    ];

    if (mediaItem.thumb_url) {
        const thumbnailName = path.basename(mediaItem.thumb_url);

        filePaths.push(
            safeFilePath(THUMB_DIR, thumbnailName)
        );
    }

    // Database record is already deleted.
    // Missing physical files are harmless; other cleanup errors
    // are logged for server maintenance.
    const cleanupResults = await Promise.allSettled(
        filePaths.map((filePath) => removeFile(filePath))
    );

    for (const result of cleanupResults) {
        if (result.status === 'rejected') {
            console.error(
                'Media file cleanup failed:',
                result.reason?.message
            );
        }
    }

    await logActivity({
        userId: req.user.id,
        action: 'media.deleted',
        entityType: 'media',
        entityId: id,
        meta: {
            filename: mediaItem.filename,
        },
        ip: req.ip,
    });

    res.json({
        success: true,
        message: 'Media record deleted successfully.',
    });
});