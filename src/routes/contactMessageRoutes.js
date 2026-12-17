import { Router } from 'express';

import {
    getContactMessages,
    getContactMessageById,
    updateContactMessageReadStatus,
    deleteContactMessage
} from '../controllers/contactMessageController.js';

import { requirePermission } from '../middleware/requirePermission.js';

const router = Router();

router.get(
    '/',
    requirePermission('contacts.view'),
    getContactMessages
);

router.get(
    '/:id',
    requirePermission('contacts.view'),
    getContactMessageById
);

router.patch(
    '/:id/read-status',
    requirePermission('contacts.manage'),
    updateContactMessageReadStatus
);

router.delete(
    '/:id',
    requirePermission('contacts.delete'),
    deleteContactMessage
);

export default router;