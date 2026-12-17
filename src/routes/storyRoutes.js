import { Router } from 'express';

import {
  requirePermission,
} from '../middleware/requirePermission.js';

import {
  getStories,
  getStory,
  createStory,
  updateStory,
  updateStorySlides,
  publishStory,
  scheduleStory,
  unpublishStory,
  reorderStories,
  deleteStory,
} from '../controllers/storyController.js';

const router = Router();

// List stories.
router.get(
  '/',
  requirePermission('stories.view'),
  getStories
);

// Create story.
router.post(
  '/',
  requirePermission('stories.create'),
  createStory
);

// Reorder stories.
router.put(
  '/reorder',
  requirePermission('stories.update'),
  reorderStories
);

// View story details and slides.
router.get(
  '/:id',
  requirePermission('stories.view'),
  getStory
);

// Replace/reorder story slides.
router.put(
  '/:id/slides',
  requirePermission('stories.update'),
  updateStorySlides
);

// Publish immediately.
router.post(
  '/:id/publish',
  requirePermission('stories.publish'),
  publishStory
);

// Schedule future publication.
router.post(
  '/:id/schedule',
  requirePermission('stories.publish'),
  scheduleStory
);

// Move back to drafts.
router.post(
  '/:id/unpublish',
  requirePermission('stories.publish'),
  unpublishStory
);

// Update story metadata.
router.patch(
  '/:id',
  requirePermission('stories.update'),
  updateStory
);

// Delete story.
router.delete(
  '/:id',
  requirePermission('stories.delete'),
  deleteStory
);

export default router;