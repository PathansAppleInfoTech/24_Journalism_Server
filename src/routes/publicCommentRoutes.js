import { Router } from 'express';

import {
  getPublicArticleComments,
  createPublicComment
} from '../controllers/commentController.js';

const router = Router();

router.get(
  '/article/:articleId',
  getPublicArticleComments
);

router.post(
  '/',
  createPublicComment
);

export default router;