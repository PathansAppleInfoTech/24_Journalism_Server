import { Router } from 'express';

import {
  getPublicSiteSettings
} from '../controllers/siteSettingsController.js';

const router = Router();

router.get('/public', getPublicSiteSettings);

export default router;