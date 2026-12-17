import pool from '../config/db.js';
import { logActivity } from '../services/activityService.js';

const parseId = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const parsePagination = (query) => {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(
    100,
    Math.max(1, Number.parseInt(query.limit, 10) || 20)
  );

  return {
    page,
    limit,
    offset: (page - 1) * limit
  };
};

const cleanText = (value) => {
  return typeof value === 'string'
    ? value.replace(/\0/g, '').trim()
    : '';
};

const isValidEmail = (email) => {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
};

const sendError = (res, status, message) => {
  return res.status(status).json({
    success: false,
    message
  });
};

/*
|--------------------------------------------------------------------------
| PUBLIC: SUBMIT CONTACT MESSAGE
|--------------------------------------------------------------------------
*/

export const createContactMessage = async (req, res) => {
  try {
    const name = cleanText(req.body?.name);
    const email = cleanText(req.body?.email).toLowerCase();
    const subject = cleanText(req.body?.subject);
    const message = cleanText(req.body?.message);

    if (!name || name.length > 120) {
      return sendError(res, 400, 'Please enter a valid name.');
    }

    if (!email || email.length > 190 || !isValidEmail(email)) {
      return sendError(res, 400, 'Please enter a valid email address.');
    }

    if (subject.length > 200) {
      return sendError(res, 400, 'Subject must not exceed 200 characters.');
    }

    if (!message || message.length > 20000) {
      return sendError(
        res,
        400,
        'Please enter a message under 20,000 characters.'
      );
    }

    const [result] = await pool.execute(
      `
        INSERT INTO contact_messages (
          name,
          email,
          subject,
          message,
          is_read,
          created_at
        )
        VALUES (?, ?, ?, ?, 0, NOW())
      `,
      [
        name,
        email,
        subject || null,
        message
      ]
    );

    return res.status(201).json({
      success: true,
      message: 'Your message has been submitted successfully.',
      data: {
        id: result.insertId
      }
    });
  } catch (error) {
    console.error('Create contact message error:', error);

    return sendError(
      res,
      500,
      'Unable to submit your message. Please try again.'
    );
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: GET CONTACT MESSAGE INBOX
|--------------------------------------------------------------------------
*/

export const getContactMessages = async (req, res) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const readFilter = cleanText(req.query.status || 'all');
    const search = cleanText(req.query.search || '');

    if (!['all', 'unread', 'read'].includes(readFilter)) {
      return sendError(res, 400, 'Invalid message status filter.');
    }

    const conditions = [];
    const params = [];

    if (readFilter === 'unread') {
      conditions.push('is_read = 0');
    } else if (readFilter === 'read') {
      conditions.push('is_read = 1');
    }

    if (search) {
      conditions.push(`
        (
          name LIKE ?
          OR email LIKE ?
          OR subject LIKE ?
          OR message LIKE ?
        )
      `);

      const searchTerm = `%${search}%`;

      params.push(
        searchTerm,
        searchTerm,
        searchTerm,
        searchTerm
      );
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(' AND ')}`
      : '';

    const [countRows] = await pool.execute(
      `
        SELECT COUNT(*) AS total
        FROM contact_messages
        ${whereClause}
      `,
      params
    );

    const [messages] = await pool.execute(
      `
        SELECT
          id,
          name,
          email,
          subject,
          message,
          is_read,
          created_at
        FROM contact_messages
        ${whereClause}
        ORDER BY created_at DESC, id DESC
        LIMIT ? OFFSET ?
      `,
      [...params, limit, offset]
    );

    const [statsRows] = await pool.execute(`
      SELECT
        COUNT(*) AS total,
        COALESCE(SUM(is_read = 0), 0) AS unread,
        COALESCE(SUM(is_read = 1), 0) AS read_count
      FROM contact_messages
    `);

    return res.json({
      success: true,
      data: {
        messages,
        stats: statsRows[0],
        pagination: {
          page,
          limit,
          total: countRows[0].total,
          totalPages: Math.ceil(countRows[0].total / limit)
        }
      }
    });
  } catch (error) {
    console.error('Get contact messages error:', error);

    return sendError(res, 500, 'Unable to load contact messages.');
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: GET SINGLE CONTACT MESSAGE
|--------------------------------------------------------------------------
*/

export const getContactMessageById = async (req, res) => {
  try {
    const id = parseId(req.params.id);

    if (!id) {
      return sendError(res, 400, 'Invalid message ID.');
    }

    const [rows] = await pool.execute(
      `
        SELECT
          id,
          name,
          email,
          subject,
          message,
          is_read,
          created_at
        FROM contact_messages
        WHERE id = ?
        LIMIT 1
      `,
      [id]
    );

    if (!rows.length) {
      return sendError(res, 404, 'Contact message not found.');
    }

    return res.json({
      success: true,
      data: rows[0]
    });
  } catch (error) {
    console.error('Get contact message error:', error);

    return sendError(res, 500, 'Unable to load contact message.');
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: UPDATE READ / UNREAD STATUS
|--------------------------------------------------------------------------
*/

export const updateContactMessageReadStatus = async (req, res) => {
  try {
    const id = parseId(req.params.id);
    const isRead = req.body?.is_read;

    if (!id) {
      return sendError(res, 400, 'Invalid message ID.');
    }

    if (typeof isRead !== 'boolean' && isRead !== 0 && isRead !== 1) {
      return sendError(res, 400, 'is_read must be true or false.');
    }

    const readValue = isRead === true || isRead === 1 ? 1 : 0;

    const [existing] = await pool.execute(
      `
        SELECT id, is_read
        FROM contact_messages
        WHERE id = ?
        LIMIT 1
      `,
      [id]
    );

    if (!existing.length) {
      return sendError(res, 404, 'Contact message not found.');
    }

    const previousValue = Number(existing[0].is_read);

    if (previousValue !== readValue) {
      await pool.execute(
        `
          UPDATE contact_messages
          SET is_read = ?
          WHERE id = ?
        `,
        [readValue, id]
      );

      await logActivity({
        userId: req.user.id,
        action: readValue
          ? 'contact_message.marked_read'
          : 'contact_message.marked_unread',
        entityType: 'contact_message',
        entityId: id,
        meta: {
          previousStatus: previousValue ? 'read' : 'unread',
          newStatus: readValue ? 'read' : 'unread'
        },
        ip: req.ip
      });
    }

    return res.json({
      success: true,
      message: readValue
        ? 'Message marked as read.'
        : 'Message marked as unread.',
      data: {
        id,
        is_read: readValue
      }
    });
  } catch (error) {
    console.error('Update contact message status error:', error);

    return sendError(res, 500, 'Unable to update message status.');
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: DELETE CONTACT MESSAGE
|--------------------------------------------------------------------------
*/

export const deleteContactMessage = async (req, res) => {
  try {
    const id = parseId(req.params.id);

    if (!id) {
      return sendError(res, 400, 'Invalid message ID.');
    }

    const [existing] = await pool.execute(
      `
        SELECT id, name, email, subject
        FROM contact_messages
        WHERE id = ?
        LIMIT 1
      `,
      [id]
    );

    if (!existing.length) {
      return sendError(res, 404, 'Contact message not found.');
    }

    await pool.execute(
      'DELETE FROM contact_messages WHERE id = ?',
      [id]
    );

    await logActivity({
      userId: req.user.id,
      action: 'contact_message.deleted',
      entityType: 'contact_message',
      entityId: id,
      meta: {
        name: existing[0].name,
        email: existing[0].email,
        subject: existing[0].subject
      },
      ip: req.ip
    });

    return res.json({
      success: true,
      message: 'Contact message deleted successfully.'
    });
  } catch (error) {
    console.error('Delete contact message error:', error);

    return sendError(res, 500, 'Unable to delete contact message.');
  }
};