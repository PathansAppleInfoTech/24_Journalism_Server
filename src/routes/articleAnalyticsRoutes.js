import { Router } from 'express';

import {
    getArticleAnalyticsOverview,
    getDailyArticleViews,
    getTopViewedArticles,
    getArticleAnalyticsById
} from '../controllers/articleAnalyticsController.js';

import { requirePermission } from '../middleware/requirePermission.js';

const router = Router();

router.use(requirePermission('analytics.view'));

router.get('/overview', getArticleAnalyticsOverview);

router.get('/daily', getDailyArticleViews);

router.get('/top-articles', getTopViewedArticles);

router.get('/:articleId', getArticleAnalyticsById);

export default router;