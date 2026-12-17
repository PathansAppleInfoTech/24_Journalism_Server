import { Router } from 'express';

import {
  getPublicArticles,
  getPublicArticle,
} from '../controllers/articleController.js';

const router = Router();

router.get('/', getPublicArticles);

router.get('/:slug', getPublicArticle);

export default router;