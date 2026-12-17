import cron from 'node-cron';

import db from '../config/db.js';
import { logActivity } from './activityService.js';

let schedulerStarted = false;

export function startArticleScheduler() {
    if (schedulerStarted) return;

    schedulerStarted = true;

    cron.schedule('* * * * *', async () => {
        try {
            const [dueArticles] = await db.query(
                `SELECT id, title, author_id
         FROM articles
         WHERE status = 'scheduled'
           AND scheduled_at IS NOT NULL
           AND scheduled_at <= NOW()
         ORDER BY scheduled_at ASC
         LIMIT 100`
            );

            for (const article of dueArticles) {
                const [result] = await db.query(
                    `UPDATE articles
           SET status = 'published',
               published_at = COALESCE(scheduled_at, NOW()),
               updated_at = NOW()
           WHERE id = ?
             AND status = 'scheduled'
             AND scheduled_at <= NOW()`,
                    [article.id]
                );

                // A zero affected-row result means another worker
                // already published the article or it was changed.
                if (result.affectedRows > 0) {
                    await logActivity({
                        userId: null,
                        action: 'article.auto_published',
                        entityType: 'article',
                        entityId: article.id,
                        meta: {
                            title: article.title,
                            scheduledPublication: true,
                        },
                    });

                    console.log(
                        `Scheduled article published: ${article.id}`
                    );
                }
            }

        } catch (error) {
            console.error(
                'Article scheduler error:',
                error.message
            );
        }
    });
}