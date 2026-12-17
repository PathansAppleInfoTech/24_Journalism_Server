import { Router } from 'express';

import {
  requirePermission,
} from '../middleware/requirePermission.js';

import {
  uploadMediaFiles,
} from '../middleware/mediaUpload.js';

import {
  getMedia,
  getMediaFolders,
  getMediaItem,
  uploadMedia,
  updateMedia,
  deleteMedia,
} from '../controllers/mediaController.js';

const router = Router();

// Folder list must be before /:id.
router.get(
  '/folders',
  requirePermission('media.view'),
  getMediaFolders
);

// List media.
router.get(
  '/',
  requirePermission('media.view'),
  getMedia
);

// Upload one or multiple files.
// FormData field name: files
router.post(
  '/',
  requirePermission('media.upload'),
  uploadMediaFiles,
  uploadMedia
);

// Get one media item.
router.get(
  '/:id',
  requirePermission('media.view'),
  getMediaItem
);

// Update alternative text and folder.
router.patch(
  '/:id',
  requirePermission('media.update'),
  updateMedia
);

// Safely delete media.
router.delete(
  '/:id',
  requirePermission('media.delete'),
  deleteMedia
);

export default router;