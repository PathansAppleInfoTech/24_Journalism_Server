import { Router } from 'express';

import {
    getActivityLogStats,
    getActivityLogs,
    getActivityLogById
} from '../controllers/activityLogController.js';

import { requirePermission } from '../middleware/requirePermission.js';

const router = Router();

router.get(
    '/stats',
    requirePermission('activity.view'),
    getActivityLogStats
);

router.get(
    '/',
    requirePermission('activity.view'),
    getActivityLogs
);

router.get(
    '/:id',
    requirePermission('activity.view'),
    getActivityLogById
);

export default router;