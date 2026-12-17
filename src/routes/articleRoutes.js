import { Router } from 'express';

import {
  requirePermission,
} from '../middleware/requirePermission.js';

import {
  getArticles,
  getArticle,
  createArticle,
  updateArticle,
  submitArticleForReview,
  reviewArticle,
  publishArticle,
  scheduleArticle,
  archiveArticle,
} from '../controllers/articleController.js';

const router = Router();

// List articles.
router.get(
  '/',
  requirePermission('articles.view'),
  getArticles
);

// Create draft.
router.post(
  '/',
  requirePermission('articles.create'),
  createArticle
);

// Submit for editorial review.
// Controller checks whether the user can edit this article.
router.post(
  '/:id/submit',
  submitArticleForReview
);

// Review and approve/reject.
router.post(
  '/:id/review',
  requirePermission('articles.review'),
  reviewArticle
);

// Publish immediately.
router.post(
  '/:id/publish',
  requirePermission('articles.publish'),
  publishArticle
);

// Schedule publication.
router.post(
  '/:id/schedule',
  requirePermission('articles.schedule'),
  scheduleArticle
);

// Get article details.
router.get(
  '/:id',
  requirePermission('articles.view'),
  getArticle
);

// Update article.
router.patch(
  '/:id',
  updateArticle
);

// Archive article instead of permanently deleting it.
router.delete(
  '/:id',
  requirePermission('articles.delete'),
  archiveArticle
);

export default router;