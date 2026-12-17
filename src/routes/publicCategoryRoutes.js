import { Router } from 'express';

import {
  getPublicCategories,
  getPublicNavigationCategories,
  getPublicCategoryBySlug
} from '../controllers/publicCategoryController.js';

const router = Router();

// Keep specific routes before the dynamic slug route.
router.get('/navigation', getPublicNavigationCategories);

router.get('/', getPublicCategories);

router.get('/:slug', getPublicCategoryBySlug);

export default router;