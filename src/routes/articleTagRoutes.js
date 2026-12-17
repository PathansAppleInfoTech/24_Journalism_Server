import { Router } from 'express';

import {
  requirePermission,
} from '../middleware/requirePermission.js';

import {
  getArticleTags,
  updateArticleTags,
} from '../controllers/articleTagController.js';

const router = Router();

// Get the tags assigned to an article.
router.get(
  '/:articleId/tags',
  requirePermission('articles.view'),
  getArticleTags
);

// Replace article tag assignments.
// Controller checks whether the user can edit that article.
router.put(
  '/:articleId/tags',
  updateArticleTags
);

export default router;