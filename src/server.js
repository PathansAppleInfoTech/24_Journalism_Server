import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import cookieParser from 'cookie-parser';

import db from './config/db.js';
import { UPLOAD_DIR } from './config/uploadPaths.js';

import authRoutes from './routes/authRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import publicArticleRoutes from './routes/publicArticleRoutes.js';
import publicStoryRoutes from './routes/publicStoryRoutes.js';
import publicAdvertisementRoutes from './routes/publicAdvertisementRoutes.js';
import publicCommentRoutes from './routes/publicCommentRoutes.js';
import publicContactRoutes from './routes/publicContactRoutes.js';
import publicSiteSettingsRoutes from './routes/publicSiteSettingsRoutes.js';
import publicReaderPollRoutes from './routes/publicReaderPollRoutes.js';
import publicCategoryRoutes from './routes/publicCategoryRoutes.js';
import publicArticleAnalyticsRoutes from './routes/publicArticleAnalyticsRoutes.js';

const app = express();

const allowedOrigins = (
  process.env.CLIENT_URL || 'http://localhost:5173'
)
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(helmet({
  crossOriginResourcePolicy: {
    policy: 'cross-origin',
  },
}));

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

// Validate browser origin for state-changing requests.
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
app.use(cookieParser());

// Uploaded media.
app.use(
  '/uploads',
  express.static(UPLOAD_DIR, {
    etag: true,
    maxAge: '7d',
    immutable: true,
  })
);

// General API rate limit.
app.use('/api', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
}));

// Health.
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

// Public APIs.
app.use('/api/articles', publicArticleRoutes);
app.use('/api/stories', publicStoryRoutes);
app.use('/api/advertisements', publicAdvertisementRoutes);
app.use('/api/comments', publicCommentRoutes);
app.use('/api/contact', publicContactRoutes);
app.use('/api/settings', publicSiteSettingsRoutes);
app.use('/api/reader-poll', publicReaderPollRoutes);
app.use('/api/categories', publicCategoryRoutes);
app.use('/api/article-analytics', publicArticleAnalyticsRoutes);


// Protected admin APIs.
app.use('/api/admin', adminRoutes);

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