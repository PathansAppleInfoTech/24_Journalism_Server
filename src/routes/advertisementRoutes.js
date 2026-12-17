import { Router } from 'express';

import {
  requirePermission,
} from '../middleware/requirePermission.js';

import {
  getAdvertisements,
  getAdvertisement,
  createAdvertisement,
  updateAdvertisement,
  updateAdvertisementStatus,
  deleteAdvertisement,
  getAdvertisementAnalytics,
  getSingleAdvertisementAnalytics,
} from '../controllers/advertisementController.js';

const router = Router();

// Analytics overview must be declared before /:id.
router.get(
  '/analytics/overview',
  requirePermission('advertisements.view'),
  getAdvertisementAnalytics
);

// List advertisements.
router.get(
  '/',
  requirePermission('advertisements.view'),
  getAdvertisements
);

// Create advertisement.
router.post(
  '/',
  requirePermission('advertisements.create'),
  createAdvertisement
);

// Individual analytics.
router.get(
  '/:id/analytics',
  requirePermission('advertisements.view'),
  getSingleAdvertisementAnalytics
);

// Activate/deactivate.
router.patch(
  '/:id/status',
  requirePermission('advertisements.update'),
  updateAdvertisementStatus
);

// Get one advertisement.
router.get(
  '/:id',
  requirePermission('advertisements.view'),
  getAdvertisement
);

// Update advertisement.
router.patch(
  '/:id',
  requirePermission('advertisements.update'),
  updateAdvertisement
);

// Delete advertisement.
router.delete(
  '/:id',
  requirePermission('advertisements.delete'),
  deleteAdvertisement
);

export default router;