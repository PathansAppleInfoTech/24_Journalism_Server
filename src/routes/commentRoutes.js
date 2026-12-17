import { Router } from 'express';

import {
    getAdminComments,
    getAdminCommentById,
    updateCommentStatus,
    deleteComment
} from '../controllers/commentController.js';

import { requirePermission } from '../middleware/requirePermission.js';

const router = Router();

router.get(
    '/',
    requirePermission('comments.view'),
    getAdminComments
);

router.get(
    '/:id',
    requirePermission('comments.view'),
    getAdminCommentById
);

router.patch(
    '/:id/status',
    requirePermission('comments.moderate'),
    updateCommentStatus
);

router.delete(
    '/:id',
    requirePermission('comments.delete'),
    deleteComment
);

export default router;