import { Router } from 'express';

import {
  requirePermission,
} from '../middleware/requirePermission.js';

import {
  getTags,
  getTag,
  createTag,
  updateTag,
  deleteTag,
} from '../controllers/tagController.js';

const router = Router();

router.get(
  '/',
  requirePermission('tags.view'),
  getTags
);

router.get(
  '/:id',
  requirePermission('tags.view'),
  getTag
);

router.post(
  '/',
  requirePermission('tags.create'),
  createTag
);

router.patch(
  '/:id',
  requirePermission('tags.update'),
  updateTag
);

router.delete(
  '/:id',
  requirePermission('tags.delete'),
  deleteTag
);

export default router;