import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import cookieParser from 'cookie-parser';

import db from './config/db.js';
import authRoutes from './routes/authRoutes.js';

const app = express();

const allowedOrigins = (
  process.env.CLIENT_URL || 'http://localhost:5173'
)
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);

app.use(helmet());

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    return callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'X-Requested-With'],
}));

// Protect cookie-authenticated state-changing requests.
app.use((req, res, next) => {
  const unsafeMethods = ['POST', 'PUT', 'PATCH', 'DELETE'];
  const origin = req.get('origin');

  if (
    unsafeMethods.includes(req.method) &&
    origin &&
    !allowedOrigins.includes(origin)
  ) {
    return res.status(403).json({
      success: false,
      message: 'Request origin is not allowed.',
    });
  }

  next();
});

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));

// Parse HttpOnly cookies.
app.use(cookieParser());

// General API rate limiter.
app.use('/api', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
}));

// Health check.
app.get('/api/health', async (req, res, next) => {
  try {
    await db.query('SELECT 1');

    res.json({
      success: true,
      message: '24 Journalism API is running',
      database: 'Connected',
    });

  } catch (error) {
    next(error);
  }
});

// Authentication.
app.use('/api/auth', authRoutes);

// Not found.
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.path}`,
  });
});

// Global error handler.
app.use((error, req, res, next) => {
  console.error(error);

  const status =
    error.message === 'Not allowed by CORS'
      ? 403
      : error.status || 500;

  res.status(status).json({
    success: false,
    message: process.env.NODE_ENV === 'production'
      ? 'Server error'
      : error.message,
  });
});

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  console.log(
    `24 Journalism API running on http://localhost:${PORT}`
  );
});