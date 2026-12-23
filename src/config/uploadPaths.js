
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const currentDirectory = path.dirname(
  fileURLToPath(import.meta.url)
);

// Local development fallback
const defaultUploadDirectory = path.resolve(
  currentDirectory,
  '../../uploads'
);

// Production can override this with the UPLOAD_DIR environment variable.
export const UPLOAD_DIR = path.resolve(
  process.env.UPLOAD_DIR?.trim() || defaultUploadDirectory
);

// Keep thumbnails inside the permanent uploads directory.
export const THUMB_DIR = path.join(
  UPLOAD_DIR,
  'thumbs'
);

// Create directories automatically.
fs.mkdirSync(UPLOAD_DIR, {
  recursive: true,
});

fs.mkdirSync(THUMB_DIR, {
  recursive: true,
});
