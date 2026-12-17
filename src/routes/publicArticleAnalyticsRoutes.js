import { Router } from 'express';

import {
  recordArticleView
} from '../controllers/articleAnalyticsController.js';

const router = Router();

router.post('/view', recordArticleView);

export default router;