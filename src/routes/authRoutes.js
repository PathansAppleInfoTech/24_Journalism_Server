import { Router } from 'express';
import rateLimit from 'express-rate-limit';

import {
  login,
  refresh,
  logout,
  getMe,
} from '../controllers/authController.js';

import { authenticate } from '../middleware/auth.js';

const router = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: 'LOGIN_LIMIT_EXCEEDED',
    message: 'Too many login attempts. Please try again later.',
  },
});

const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: 'REFRESH_LIMIT_EXCEEDED',
    message: 'Too many session refresh requests.',
  },
});

router.post('/login', loginLimiter, login);

router.post('/refresh', refreshLimiter, refresh);

router.post('/logout', logout);

router.get('/me', authenticate, getMe);

export default router;