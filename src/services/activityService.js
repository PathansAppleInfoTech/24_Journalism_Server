import db from '../config/db.js';

export async function logActivity({
  userId,
  action,
  entityType = null,
  entityId = null,
  meta = {},
  ip = null,
}) {
  try {
    await db.query(
      `INSERT INTO activity_logs (
        action,
        entity_type,
        entity_id,
        meta,
        ip,
        created_at,
        user_id
      )
      VALUES (?, ?, ?, ?, ?, NOW(), ?)`,
      [
        String(action).slice(0, 60),
        entityType ? String(entityType).slice(0, 40) : null,
        entityId || null,
        JSON.stringify(meta || {}),
        ip ? String(ip).slice(0, 64) : null,
        userId || null,
      ]
    );
  } catch (error) {
    // Activity logging must not undo a successful user operation.
    console.error('Activity logging failed:', error.message);
  }
}