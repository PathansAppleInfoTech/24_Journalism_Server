import { Router } from 'express';

import {
  getPublicAdvertisements,
  recordAdvertisementImpression,
  trackAdvertisementClick,
} from '../controllers/advertisementController.js';

const router = Router();

// Get advertisements for a specific website position.
router.get('/', getPublicAdvertisements);

// Record an impression when an ad is actually displayed.
router.post('/:id/impression', recordAdvertisementImpression);

// Record a click and redirect to the advertiser's website.
router.get('/:id/click', trackAdvertisementClick);

export default router;