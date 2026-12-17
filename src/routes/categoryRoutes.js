import { Router } from 'express';

import {
  requirePermission,
} from '../middleware/requirePermission.js';

import {
  getCategories,
  getCategory,
  createCategory,
  updateCategory,
  updateCategoryStatus,
  reorderCategories,
  deleteCategory,
} from '../controllers/categoryController.js';

const router = Router();

// List and view categories.
router.get(
  '/',
  requirePermission('categories.view'),
  getCategories
);

router.get(
  '/:id',
  requirePermission('categories.view'),
  getCategory
);

// Create.
router.post(
  '/',
  requirePermission('categories.create'),
  createCategory
);

// Reorder. Keep this before any parameter route.
router.put(
  '/reorder',
  requirePermission('categories.update'),
  reorderCategories
);

// Update.
router.patch(
  '/:id',
  requirePermission('categories.update'),
  updateCategory
);

// Activate and deactivate.
router.patch(
  '/:id/status',
  requirePermission('categories.update'),
  updateCategoryStatus
);

// Delete.
router.delete(
  '/:id',
  requirePermission('categories.delete'),
  deleteCategory
);

export default router;