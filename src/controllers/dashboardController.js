import db from '../config/db.js';

const toNumber = (value) => Number(value ?? 0);

export async function getDashboardOverview(req, res, next) {
    try {
        const [
            articleResult,
            categoryResult,
            storyResult,
            advertisementResult,
            teamResult,
            recentArticleResult,
            popularArticleResult,
            categoryPerformanceResult,
            publishingTrendResult,
            activityResult,
        ] = await Promise.all([

            // 1. ARTICLE STATISTICS
            db.query(`
        SELECT
          COUNT(*) AS total,
          COALESCE(SUM(status = 'published'), 0) AS published,
          COALESCE(SUM(status = 'draft'), 0) AS drafts,
          COALESCE(SUM(status = 'in_review'), 0) AS in_review,
          COALESCE(SUM(status = 'rejected'), 0) AS rejected,
          COALESCE(SUM(status = 'scheduled'), 0) AS scheduled,
          COALESCE(SUM(status = 'archived'), 0) AS archived,
          COALESCE(SUM(views_count), 0) AS total_views,
          COALESCE(SUM(is_featured = 1), 0) AS featured,
          COALESCE(SUM(is_breaking = 1), 0) AS breaking
        FROM articles
      `),

            // 2. CATEGORY STATISTICS
            db.query(`
        SELECT
          COUNT(*) AS total,
          COALESCE(SUM(is_active = 1), 0) AS active
        FROM categories
      `),

            // 3. STORY STATISTICS
            db.query(`
        SELECT
          COUNT(*) AS total,
          COALESCE(SUM(status = 'published'), 0) AS published,
          COALESCE(SUM(status = 'draft'), 0) AS drafts,

          COALESCE(SUM(
            status = 'published'
            AND (publish_at IS NULL OR publish_at <= NOW())
            AND (expires_at IS NULL OR expires_at > NOW())
          ), 0) AS active

        FROM stories
      `),

            // 4. ADVERTISEMENT STATISTICS
            db.query(`
        SELECT
          COUNT(*) AS total,

          COALESCE(SUM(
            is_active = 1
            AND (starts_at IS NULL OR starts_at <= NOW())
            AND (ends_at IS NULL OR ends_at >= NOW())
          ), 0) AS active,

          COALESCE(SUM(impressions_count), 0) AS impressions,
          COALESCE(SUM(clicks_count), 0) AS clicks

        FROM advertisements
      `),

            // 5. TEAM STATISTICS
            db.query(`
        SELECT
          COUNT(*) AS total,
          COALESCE(SUM(is_active = 1), 0) AS active
        FROM users
      `),

            // 6. RECENT ARTICLES
            db.query(`
        SELECT
          a.id,
          a.title,
          a.slug,
          a.status,
          a.is_featured,
          a.is_breaking,
          a.views_count,
          a.published_at,
          a.scheduled_at,
          a.created_at,
          a.updated_at,

          c.name AS category,
          u.name AS author

        FROM articles a

        LEFT JOIN categories c
          ON c.id = a.category_id

        LEFT JOIN users u
          ON u.id = a.author_id

        ORDER BY a.updated_at DESC, a.id DESC
        LIMIT 8
      `),

            // 7. MOST VIEWED ARTICLES
            db.query(`
        SELECT
          a.id,
          a.title,
          a.slug,
          a.views_count,
          a.published_at,
          c.name AS category

        FROM articles a

        LEFT JOIN categories c
          ON c.id = a.category_id

        WHERE a.status = 'published'

        ORDER BY a.views_count DESC, a.id DESC
        LIMIT 5
      `),

            // 8. CATEGORY PERFORMANCE
            db.query(`
        SELECT
          c.id,
          c.name,
          c.slug,

          COUNT(a.id) AS total_articles,

          COALESCE(SUM(
            CASE WHEN a.status = 'published' THEN 1 ELSE 0 END
          ), 0) AS published_articles,

          COALESCE(SUM(
            CASE WHEN a.status = 'published'
              THEN a.views_count ELSE 0 END
          ), 0) AS total_views

        FROM categories c

        LEFT JOIN articles a
          ON a.category_id = c.id

        WHERE c.is_active = 1

        GROUP BY c.id, c.name, c.slug

        ORDER BY total_views DESC, total_articles DESC

        LIMIT 8
      `),

            // 9. LAST SEVEN DAYS PUBLISHING TREND
            // 9. LAST SEVEN DAYS PUBLISHING TREND
            db.query(`
  SELECT
    DATE_FORMAT(published_at, '%Y-%m-%d') AS date,
    COUNT(*) AS count

  FROM articles

  WHERE
    status = 'published'
    AND published_at IS NOT NULL
    AND published_at >= DATE_SUB(CURDATE(), INTERVAL 6 DAY)

  GROUP BY DATE_FORMAT(published_at, '%Y-%m-%d')

  ORDER BY DATE_FORMAT(published_at, '%Y-%m-%d') ASC
`),

            // 10. RECENT ADMIN ACTIVITY
            db.query(`
        SELECT
          al.id,
          al.action,
          al.entity_type,
          al.entity_id,
          al.meta,
          al.ip,
          al.created_at,

          u.name AS user_name,
          u.email AS user_email

        FROM activity_logs al

        LEFT JOIN users u
          ON u.id = al.user_id

        ORDER BY al.created_at DESC, al.id DESC

        LIMIT 10
      `),
        ]);

        // Extract query results.
        const articleStats = articleResult[0][0] || {};
        const categoryStats = categoryResult[0][0] || {};
        const storyStats = storyResult[0][0] || {};
        const advertisementStats = advertisementResult[0][0] || {};
        const teamStats = teamResult[0][0] || {};

        return res.json({
            success: true,

            generatedAt: new Date().toISOString(),

            stats: {
                articles: {
                    total: toNumber(articleStats.total),
                    published: toNumber(articleStats.published),
                    drafts: toNumber(articleStats.drafts),
                    inReview: toNumber(articleStats.in_review),
                    rejected: toNumber(articleStats.rejected),
                    scheduled: toNumber(articleStats.scheduled),
                    archived: toNumber(articleStats.archived),
                    totalViews: toNumber(articleStats.total_views),
                    featured: toNumber(articleStats.featured),
                    breaking: toNumber(articleStats.breaking),
                },

                categories: {
                    total: toNumber(categoryStats.total),
                    active: toNumber(categoryStats.active),
                },

                stories: {
                    total: toNumber(storyStats.total),
                    published: toNumber(storyStats.published),
                    drafts: toNumber(storyStats.drafts),
                    active: toNumber(storyStats.active),
                },

                advertisements: {
                    total: toNumber(advertisementStats.total),
                    active: toNumber(advertisementStats.active),
                    impressions: toNumber(advertisementStats.impressions),
                    clicks: toNumber(advertisementStats.clicks),
                },

                team: {
                    total: toNumber(teamStats.total),
                    active: toNumber(teamStats.active),
                },
            },

            recentArticles: recentArticleResult[0],

            popularArticles: popularArticleResult[0],

            categoryPerformance: categoryPerformanceResult[0],

            publishingTrend: publishingTrendResult[0],

            recentActivity: activityResult[0],
        });

    } catch (error) {
        next(error);
    }
}