import dotenv from 'dotenv';
dotenv.config();

import db from '../config/db.js';

const statements = [

  // 1. USERS
  `
  CREATE TABLE IF NOT EXISTS users (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    email VARCHAR(190) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,

    role ENUM(
      'super_admin',
      'admin',
      'editor',
      'reporter'
    ) NOT NULL DEFAULT 'reporter',

    designation VARCHAR(150) NULL,
    avatar_url VARCHAR(2048) NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    last_login_at DATETIME NULL,

    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ON UPDATE CURRENT_TIMESTAMP,

    INDEX idx_users_role (role),
    INDEX idx_users_active (is_active)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `,

  // 2. CATEGORIES
  `
  CREATE TABLE IF NOT EXISTS categories (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    parent_id BIGINT UNSIGNED NULL,

    name VARCHAR(120) NOT NULL,
    slug VARCHAR(150) NOT NULL UNIQUE,
    description TEXT NULL,

    display_order INT NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ON UPDATE CURRENT_TIMESTAMP,

    INDEX idx_categories_parent (parent_id),
    INDEX idx_categories_active (is_active),

    CONSTRAINT fk_categories_parent
      FOREIGN KEY (parent_id)
      REFERENCES categories(id)
      ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `,

  // 3. MEDIA
  `
  CREATE TABLE IF NOT EXISTS media (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,

    uploaded_by BIGINT UNSIGNED NULL,

    file_name VARCHAR(255) NOT NULL,
    original_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(150) NOT NULL,

    media_type ENUM(
      'image',
      'video',
      'document'
    ) NOT NULL DEFAULT 'image',

    file_size BIGINT UNSIGNED NOT NULL DEFAULT 0,
    file_url VARCHAR(2048) NOT NULL,
    alt_text VARCHAR(500) NULL,

    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

    INDEX idx_media_uploaded_by (uploaded_by),
    INDEX idx_media_type (media_type),

    CONSTRAINT fk_media_user
      FOREIGN KEY (uploaded_by)
      REFERENCES users(id)
      ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `,

  // 4. ARTICLES
  `
  CREATE TABLE IF NOT EXISTS articles (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,

    author_id BIGINT UNSIGNED NULL,
    category_id BIGINT UNSIGNED NULL,
    featured_media_id BIGINT UNSIGNED NULL,

    title VARCHAR(255) NOT NULL,
    slug VARCHAR(300) NOT NULL UNIQUE,
    excerpt TEXT NULL,

    content_blocks JSON NULL,
    content_text LONGTEXT NULL,

    featured_image_url VARCHAR(2048) NULL,
    image_caption VARCHAR(500) NULL,

    status ENUM(
      'draft',
      'in_review',
      'scheduled',
      'published',
      'archived'
    ) NOT NULL DEFAULT 'draft',

    is_featured BOOLEAN NOT NULL DEFAULT FALSE,
    is_breaking BOOLEAN NOT NULL DEFAULT FALSE,
    allow_comments BOOLEAN NOT NULL DEFAULT TRUE,

    published_at DATETIME NULL,

    seo_title VARCHAR(255) NULL,
    seo_description VARCHAR(320) NULL,

    views BIGINT UNSIGNED NOT NULL DEFAULT 0,

    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ON UPDATE CURRENT_TIMESTAMP,

    INDEX idx_articles_status (status),
    INDEX idx_articles_published (published_at),
    INDEX idx_articles_category (category_id),
    INDEX idx_articles_author (author_id),
    INDEX idx_articles_featured (is_featured),
    INDEX idx_articles_breaking (is_breaking),

    CONSTRAINT fk_articles_author
      FOREIGN KEY (author_id)
      REFERENCES users(id)
      ON DELETE SET NULL,

    CONSTRAINT fk_articles_category
      FOREIGN KEY (category_id)
      REFERENCES categories(id)
      ON DELETE SET NULL,

    CONSTRAINT fk_articles_media
      FOREIGN KEY (featured_media_id)
      REFERENCES media(id)
      ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `,

  // 5. TAGS
  `
  CREATE TABLE IF NOT EXISTS tags (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    slug VARCHAR(120) NOT NULL UNIQUE,

    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `,

  // 6. ARTICLE TAGS
  `
  CREATE TABLE IF NOT EXISTS article_tags (
    article_id BIGINT UNSIGNED NOT NULL,
    tag_id BIGINT UNSIGNED NOT NULL,

    PRIMARY KEY (article_id, tag_id),

    CONSTRAINT fk_article_tags_article
      FOREIGN KEY (article_id)
      REFERENCES articles(id)
      ON DELETE CASCADE,

    CONSTRAINT fk_article_tags_tag
      FOREIGN KEY (tag_id)
      REFERENCES tags(id)
      ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `,

  // 7. STORIES
  `
  CREATE TABLE IF NOT EXISTS stories (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,

    created_by BIGINT UNSIGNED NULL,
    article_id BIGINT UNSIGNED NULL,

    title VARCHAR(200) NOT NULL,
    cover_image_url VARCHAR(2048) NULL,

    slides JSON NULL,

    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    expires_at DATETIME NULL,

    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ON UPDATE CURRENT_TIMESTAMP,

    INDEX idx_stories_active (is_active),
    INDEX idx_stories_expiry (expires_at),

    CONSTRAINT fk_stories_user
      FOREIGN KEY (created_by)
      REFERENCES users(id)
      ON DELETE SET NULL,

    CONSTRAINT fk_stories_article
      FOREIGN KEY (article_id)
      REFERENCES articles(id)
      ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `,

  // 8. ADVERTISEMENTS
  `
  CREATE TABLE IF NOT EXISTS advertisements (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,

    created_by BIGINT UNSIGNED NULL,

    title VARCHAR(200) NOT NULL,
    image_url VARCHAR(2048) NOT NULL,
    target_url VARCHAR(2048) NULL,

    placement VARCHAR(80) NOT NULL,

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    starts_at DATETIME NULL,
    ends_at DATETIME NULL,

    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ON UPDATE CURRENT_TIMESTAMP,

    INDEX idx_ads_active (is_active),
    INDEX idx_ads_placement (placement),

    CONSTRAINT fk_ads_user
      FOREIGN KEY (created_by)
      REFERENCES users(id)
      ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `,

  // 9. SITE SETTINGS
  `
  CREATE TABLE IF NOT EXISTS site_settings (
    setting_key VARCHAR(150) PRIMARY KEY,
    setting_value LONGTEXT NULL,

    updated_by BIGINT UNSIGNED NULL,

    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ON UPDATE CURRENT_TIMESTAMP,

    CONSTRAINT fk_settings_user
      FOREIGN KEY (updated_by)
      REFERENCES users(id)
      ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `,

  // 10. ACTIVITY LOGS
  `
  CREATE TABLE IF NOT EXISTS activity_logs (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,

    user_id BIGINT UNSIGNED NULL,

    action VARCHAR(180) NOT NULL,
    entity_type VARCHAR(100) NULL,
    entity_id BIGINT UNSIGNED NULL,

    details TEXT NULL,

    ip_address VARCHAR(45) NULL,
    user_agent VARCHAR(500) NULL,

    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

    INDEX idx_activity_user (user_id),
    INDEX idx_activity_action (action),
    INDEX idx_activity_created (created_at),

    CONSTRAINT fk_activity_user
      FOREIGN KEY (user_id)
      REFERENCES users(id)
      ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `
];

async function setupDatabase() {
  try {
    console.log('Starting database setup...');

    for (const statement of statements) {
      await db.query(statement);
    }

    console.log('-----------------------------------');
    console.log('24 Journalism database setup done.');
    console.log('10 tables are ready.');
    console.log('-----------------------------------');

  } catch (error) {
    console.error('Database setup failed:', error.message);
    process.exitCode = 1;

  } finally {
    await db.end();
  }
}

setupDatabase();