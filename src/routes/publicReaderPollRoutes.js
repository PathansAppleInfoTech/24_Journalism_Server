import { Router } from 'express';

import {
  getPublicActivePoll,
  submitReaderPollVote
} from '../controllers/readerPollController.js';

const router = Router();

router.get('/active', getPublicActivePoll);

router.post('/vote', submitReaderPollVote);

export default router;