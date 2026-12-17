import multer from 'multer';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { UPLOAD_DIR } from '../config/uploadPaths.js';


const allowedMimeTypes = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
};

const storage = multer.diskStorage({
  destination: (req, file, callback) => {
    callback(null, UPLOAD_DIR);
  },

  filename: (req, file, callback) => {
    const extension = allowedMimeTypes[file.mimetype];

    if (!extension) {
      return callback(new Error('Unsupported media format.'));
    }

    callback(null, `${randomUUID()}${extension}`);
  },
});

const upload = multer({
  storage,

  limits: {
    fileSize: 50 * 1024 * 1024,
    files: 10,
    fields: 10,
    fieldSize: 100 * 1024,
  },

  fileFilter: (req, file, callback) => {
    if (!allowedMimeTypes[file.mimetype]) {
      return callback(
        new Error('Only JPEG, PNG, WebP, GIF, MP4 and WebM files are allowed.')
      );
    }

    callback(null, true);
  },
});

export function uploadMediaFiles(req, res, next) {
  upload.array('files', 10)(req, res, (error) => {
    if (!error) {
      return next();
    }

    if (error instanceof multer.MulterError) {
      const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;

      return res.status(status).json({
        success: false,
        code: error.code,
        message:
          error.code === 'LIMIT_FILE_SIZE'
            ? 'Each uploaded file must be 50 MB or smaller.'
            : error.message,
      });
    }

    return res.status(400).json({
      success: false,
      message: error.message || 'Unable to upload media.',
    });
  });
}