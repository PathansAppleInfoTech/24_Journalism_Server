import { Router } from 'express';

import {
    getAdminReaderPolls,
    getAdminReaderPollById,
    createReaderPoll,
    updateReaderPoll,
    activateReaderPoll,
    closeReaderPoll,
    deleteReaderPoll
} from '../controllers/readerPollController.js';

import { requirePermission } from '../middleware/requirePermission.js';

const router = Router();

router.get(
    '/',
    requirePermission('reader_polls.view'),
    getAdminReaderPolls
);

router.post(
    '/',
    requirePermission('reader_polls.manage'),
    createReaderPoll
);

router.get(
    '/:id',
    requirePermission('reader_polls.view'),
    getAdminReaderPollById
);

router.put(
    '/:id',
    requirePermission('reader_polls.manage'),
    updateReaderPoll
);

router.patch(
    '/:id/activate',
    requirePermission('reader_polls.manage'),
    activateReaderPoll
);

router.patch(
    '/:id/close',
    requirePermission('reader_polls.manage'),
    closeReaderPoll
);

router.delete(
    '/:id',
    requirePermission('reader_polls.manage'),
    deleteReaderPoll
);

export default router;