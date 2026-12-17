import { Router } from 'express';

import {
  getPublicStories,
  getPublicStory,
} from '../controllers/storyController.js';

const router = Router();

// List active stories.
router.get('/', getPublicStories);

// Get one active story with all its slides.
router.get('/:id', getPublicStory);

export default router;