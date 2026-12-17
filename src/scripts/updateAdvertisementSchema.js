import dotenv from 'dotenv';
dotenv.config();

import db from '../config/db.js';

const placements = [
  'opening',
  'homepage_banner',
  'sidebar_rectangle',
  'article_inline',
  'search_banner',
  'analytics_banner',
  'home_top',
  'home_sidebar',
  'home_infeed',
  'article_sidebar',
  'article_content',
  'footer',
  'mobile',
];

async function updateAdvertisementSchema() {
  try {
    console.log('Updating advertisement schema...');

    const [columns] = await db.query(`
      SELECT COLUMN_NAME
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'advertisements'
    `);

    const existingColumns = new Set(
      columns.map((column) => column.COLUMN_NAME)
    );

    const additions = [
      {
        name: 'advertiser',
        sql: 'ALTER TABLE advertisements ADD COLUMN advertiser VARCHAR(160) NULL AFTER title',
      },
      {
        name: 'description',
        sql: 'ALTER TABLE advertisements ADD COLUMN description TEXT NULL AFTER advertiser',
      },
      {
        name: 'alt_text',
        sql: 'ALTER TABLE advertisements ADD COLUMN alt_text VARCHAR(255) NULL AFTER target_url',
      },
    ];

    for (const column of additions) {
      if (!existingColumns.has(column.name)) {
        await db.query(column.sql);
        console.log(`Added column: ${column.name}`);
      } else {
        console.log(`Already exists: ${column.name}`);
      }
    }

    const enumValues = placements
      .map((value) => `'${value}'`)
      .join(', ');

    await db.query(`
      ALTER TABLE advertisements
      MODIFY COLUMN placement ENUM(${enumValues}) NOT NULL
    `);

    console.log('Advertisement placements updated.');
    console.log('Advertisement schema is ready.');

  } catch (error) {
    console.error('Advertisement schema update failed:', error.message);
    process.exitCode = 1;

  } finally {
    await db.end();
  }
}

updateAdvertisementSchema();