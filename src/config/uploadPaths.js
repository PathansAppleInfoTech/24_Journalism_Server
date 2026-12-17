import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));

export const UPLOAD_DIR = path.resolve(
  currentDirectory,
  '../../uploads'
);

export const THUMB_DIR = path.join(
  UPLOAD_DIR,
  'thumbs'
);

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(THUMB_DIR, { recursive: true });