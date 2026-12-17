import pool from '../config/db.js';
import { logActivity } from '../services/activityService.js';
import { randomBytes, createHash } from 'node:crypto';

const POLL_COOKIE_NAME = '24j_poll_voter';
const COOKIE_MAX_AGE = 365 * 24 * 60 * 60 * 1000;

const parseId = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const cleanText = (value) => {
  return typeof value === 'string'
    ? value.replace(/\0/g, '').trim()
    : '';
};

const sendError = (res, status, message) => {
  return res.status(status).json({
    success: false,
    message
  });
};

const validatePollInput = (body) => {
  const question = cleanText(body?.question);
  const options = body?.options;

  if (!question || question.length > 300) {
    return {
      error: 'Poll question is required and must not exceed 300 characters.'
    };
  }

  if (!Array.isArray(options) || options.length !== 4) {
    return {
      error: 'A reader poll must have exactly four options.'
    };
  }

  const normalizedOptions = options.map(cleanText);

  if (normalizedOptions.some(
    (option) => !option || option.length > 200
  )) {
    return {
      error: 'Each option must be between 1 and 200 characters.'
    };
  }

  const uniqueOptions = normalizedOptions.map(
    (option) => option.toLocaleLowerCase()
  );

  if (new Set(uniqueOptions).size !== 4) {
    return {
      error: 'All four poll options must be different.'
    };
  }

  return {
    question,
    options: normalizedOptions
  };
};

/*
|--------------------------------------------------------------------------
| VOTER COOKIE
|--------------------------------------------------------------------------
*/

const getVoterHash = (req, res) => {
  let token = req.cookies?.[POLL_COOKIE_NAME];

  if (!token || !/^[a-f0-9]{64}$/.test(token)) {
    token = randomBytes(32).toString('hex');

    res.cookie(POLL_COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: COOKIE_MAX_AGE,
      path: '/api/reader-poll'
    });
  }

  return createHash('sha256')
    .update(token)
    .digest('hex');
};

/*
|--------------------------------------------------------------------------
| POLL OPTIONS AND RESULTS
|--------------------------------------------------------------------------
*/

const getPollOptions = async (executor, pollIds) => {
  if (!pollIds.length) {
    return [];
  }

  const placeholders = pollIds.map(() => '?').join(', ');

  const [rows] = await executor.execute(
    `
      SELECT
        o.id,
        o.poll_id,
        o.option_text,
        o.sort_order,
        COUNT(v.id) AS votes
      FROM reader_poll_options o
      LEFT JOIN reader_poll_votes v
        ON v.poll_id = o.poll_id
       AND v.option_id = o.id
      WHERE o.poll_id IN (${placeholders})
      GROUP BY
        o.id,
        o.poll_id,
        o.option_text,
        o.sort_order
      ORDER BY o.poll_id ASC, o.sort_order ASC
    `,
    pollIds
  );

  return rows.map((row) => ({
    id: row.id,
    poll_id: row.poll_id,
    option_text: row.option_text,
    sort_order: row.sort_order,
    votes: Number(row.votes)
  }));
};

const getPollPayload = async (
  executor,
  pollId,
  voterHash = null
) => {
  const [pollRows] = await executor.execute(
    `
      SELECT
        p.id,
        p.question,
        p.status,
        p.created_by,
        p.created_at,
        p.updated_at,
        u.name AS created_by_name
      FROM reader_polls p
      LEFT JOIN users u ON u.id = p.created_by
      WHERE p.id = ?
      LIMIT 1
    `,
    [pollId]
  );

  if (!pollRows.length) {
    return null;
  }

  const poll = pollRows[0];

  const options = await getPollOptions(executor, [pollId]);

  const totalVotes = options.reduce(
    (total, option) => total + option.votes,
    0
  );

  const results = options.map((option) => ({
    ...option,
    percentage: totalVotes
      ? Math.round((option.votes / totalVotes) * 1000) / 10
      : 0
  }));

  let votedOptionId = null;

  if (voterHash) {
    const [voteRows] = await executor.execute(
      `
        SELECT option_id
        FROM reader_poll_votes
        WHERE poll_id = ?
          AND voter_hash = ?
        LIMIT 1
      `,
      [pollId, voterHash]
    );

    if (voteRows.length) {
      votedOptionId = voteRows[0].option_id;
    }
  }

  return {
    ...poll,
    total_votes: totalVotes,
    options: results,
    ...(voterHash
      ? {
          has_voted: votedOptionId !== null,
          voted_option_id: votedOptionId
        }
      : {})
  };
};

/*
|--------------------------------------------------------------------------
| ADMIN: LIST POLLS
|--------------------------------------------------------------------------
*/

export const getAdminReaderPolls = async (req, res) => {
  try {
    const status = cleanText(req.query.status || 'all');

    if (!['all', 'draft', 'active', 'closed'].includes(status)) {
      return sendError(res, 400, 'Invalid poll status filter.');
    }

    const params = [];
    let whereClause = '';

    if (status !== 'all') {
      whereClause = 'WHERE p.status = ?';
      params.push(status);
    }

    const [pollRows] = await pool.execute(
      `
        SELECT
          p.id,
          p.question,
          p.status,
          p.created_by,
          p.created_at,
          p.updated_at,
          u.name AS created_by_name
        FROM reader_polls p
        LEFT JOIN users u ON u.id = p.created_by
        ${whereClause}
        ORDER BY p.created_at DESC, p.id DESC
      `,
      params
    );

    const pollIds = pollRows.map((poll) => poll.id);
    const options = await getPollOptions(pool, pollIds);

    const optionsByPoll = new Map();

    for (const option of options) {
      if (!optionsByPoll.has(option.poll_id)) {
        optionsByPoll.set(option.poll_id, []);
      }

      optionsByPoll.get(option.poll_id).push(option);
    }

    const polls = pollRows.map((poll) => {
      const pollOptions = optionsByPoll.get(poll.id) || [];

      return {
        ...poll,
        options: pollOptions.map((option) => ({
          ...option,
          percentage: 0
        })),
        total_votes: pollOptions.reduce(
          (total, option) => total + option.votes,
          0
        )
      };
    });

    // Calculate percentages for each poll.
    for (const poll of polls) {
      for (const option of poll.options) {
        option.percentage = poll.total_votes
          ? Math.round(
              (option.votes / poll.total_votes) * 1000
            ) / 10
          : 0;
      }
    }

    return res.json({
      success: true,
      data: {
        polls
      }
    });
  } catch (error) {
    console.error('Get admin reader polls error:', error);

    return sendError(res, 500, 'Unable to load reader polls.');
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: GET SINGLE POLL
|--------------------------------------------------------------------------
*/

export const getAdminReaderPollById = async (req, res) => {
  try {
    const id = parseId(req.params.id);

    if (!id) {
      return sendError(res, 400, 'Invalid poll ID.');
    }

    const poll = await getPollPayload(pool, id);

    if (!poll) {
      return sendError(res, 404, 'Poll not found.');
    }

    return res.json({
      success: true,
      data: poll
    });
  } catch (error) {
    console.error('Get admin reader poll error:', error);

    return sendError(res, 500, 'Unable to load poll.');
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: CREATE POLL
|--------------------------------------------------------------------------
*/

export const createReaderPoll = async (req, res) => {
  let connection;

  try {
    const validated = validatePollInput(req.body);

    if (validated.error) {
      return sendError(res, 400, validated.error);
    }

    connection = await pool.getConnection();

    await connection.beginTransaction();

    const [result] = await connection.execute(
      `
        INSERT INTO reader_polls (
          question,
          status,
          created_by,
          created_at,
          updated_at
        )
        VALUES (?, 'draft', ?, NOW(), NOW())
      `,
      [
        validated.question,
        req.user.id
      ]
    );

    const pollId = result.insertId;

    for (let index = 0; index < 4; index += 1) {
      await connection.execute(
        `
          INSERT INTO reader_poll_options (
            poll_id,
            option_text,
            sort_order
          )
          VALUES (?, ?, ?)
        `,
        [
          pollId,
          validated.options[index],
          index + 1
        ]
      );
    }

    await connection.commit();

    await logActivity({
      userId: req.user.id,
      action: 'reader_poll.created',
      entityType: 'reader_poll',
      entityId: pollId,
      meta: {
        question: validated.question,
        options: validated.options
      },
      ip: req.ip
    });

    const poll = await getPollPayload(pool, pollId);

    return res.status(201).json({
      success: true,
      message: 'Reader poll created as draft.',
      data: poll
    });
  } catch (error) {
    if (connection) {
      await connection.rollback();
    }

    console.error('Create reader poll error:', error);

    return sendError(res, 500, 'Unable to create reader poll.');
  } finally {
    if (connection) {
      connection.release();
    }
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: UPDATE POLL
|--------------------------------------------------------------------------
| Poll question/options cannot be changed after the first vote.
|--------------------------------------------------------------------------
*/

export const updateReaderPoll = async (req, res) => {
  let connection;

  try {
    const id = parseId(req.params.id);

    if (!id) {
      return sendError(res, 400, 'Invalid poll ID.');
    }

    const validated = validatePollInput(req.body);

    if (validated.error) {
      return sendError(res, 400, validated.error);
    }

    connection = await pool.getConnection();

    await connection.beginTransaction();

    const [pollRows] = await connection.execute(
      `
        SELECT id, status
        FROM reader_polls
        WHERE id = ?
        FOR UPDATE
      `,
      [id]
    );

    if (!pollRows.length) {
      await connection.rollback();
      return sendError(res, 404, 'Poll not found.');
    }

    if (pollRows[0].status === 'closed') {
      await connection.rollback();
      return sendError(res, 409, 'Closed polls cannot be edited.');
    }

    const [voteRows] = await connection.execute(
      `
        SELECT COUNT(*) AS total
        FROM reader_poll_votes
        WHERE poll_id = ?
      `,
      [id]
    );

    if (Number(voteRows[0].total) > 0) {
      await connection.rollback();

      return sendError(
        res,
        409,
        'Poll cannot be edited after voting has started.'
      );
    }

    await connection.execute(
      `
        UPDATE reader_polls
        SET question = ?, updated_at = NOW()
        WHERE id = ?
      `,
      [validated.question, id]
    );

    await connection.execute(
      'DELETE FROM reader_poll_options WHERE poll_id = ?',
      [id]
    );

    for (let index = 0; index < 4; index += 1) {
      await connection.execute(
        `
          INSERT INTO reader_poll_options (
            poll_id,
            option_text,
            sort_order
          )
          VALUES (?, ?, ?)
        `,
        [
          id,
          validated.options[index],
          index + 1
        ]
      );
    }

    await connection.commit();

    await logActivity({
      userId: req.user.id,
      action: 'reader_poll.updated',
      entityType: 'reader_poll',
      entityId: id,
      meta: {
        question: validated.question,
        options: validated.options
      },
      ip: req.ip
    });

    const poll = await getPollPayload(pool, id);

    return res.json({
      success: true,
      message: 'Reader poll updated successfully.',
      data: poll
    });
  } catch (error) {
    if (connection) {
      await connection.rollback();
    }

    console.error('Update reader poll error:', error);

    return sendError(res, 500, 'Unable to update reader poll.');
  } finally {
    if (connection) {
      connection.release();
    }
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: ACTIVATE POLL
|--------------------------------------------------------------------------
*/

export const activateReaderPoll = async (req, res) => {
  let connection;

  try {
    const id = parseId(req.params.id);

    if (!id) {
      return sendError(res, 400, 'Invalid poll ID.');
    }

    connection = await pool.getConnection();

    await connection.beginTransaction();

    const [pollRows] = await connection.execute(
      `
        SELECT id, status
        FROM reader_polls
        WHERE id = ?
        FOR UPDATE
      `,
      [id]
    );

    if (!pollRows.length) {
      await connection.rollback();
      return sendError(res, 404, 'Poll not found.');
    }

    if (pollRows[0].status === 'closed') {
      await connection.rollback();

      return sendError(
        res,
        409,
        'A closed poll cannot be activated again.'
      );
    }

    const [optionRows] = await connection.execute(
      `
        SELECT COUNT(*) AS total
        FROM reader_poll_options
        WHERE poll_id = ?
      `,
      [id]
    );

    if (Number(optionRows[0].total) !== 4) {
      await connection.rollback();

      return sendError(
        res,
        400,
        'Poll must contain exactly four options before activation.'
      );
    }

    // Close any other active poll first.
    await connection.execute(
      `
        UPDATE reader_polls
        SET status = 'closed', updated_at = NOW()
        WHERE status = 'active'
          AND id <> ?
      `,
      [id]
    );

    await connection.execute(
      `
        UPDATE reader_polls
        SET status = 'active', updated_at = NOW()
        WHERE id = ?
      `,
      [id]
    );

    await connection.commit();

    await logActivity({
      userId: req.user.id,
      action: 'reader_poll.activated',
      entityType: 'reader_poll',
      entityId: id,
      meta: {},
      ip: req.ip
    });

    const poll = await getPollPayload(pool, id);

    return res.json({
      success: true,
      message: 'Reader poll activated successfully.',
      data: poll
    });
  } catch (error) {
    if (connection) {
      await connection.rollback();
    }

    console.error('Activate reader poll error:', error);

    return sendError(res, 500, 'Unable to activate reader poll.');
  } finally {
    if (connection) {
      connection.release();
    }
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: CLOSE POLL
|--------------------------------------------------------------------------
*/

export const closeReaderPoll = async (req, res) => {
  let connection;

  try {
    const id = parseId(req.params.id);

    if (!id) {
      return sendError(res, 400, 'Invalid poll ID.');
    }

    connection = await pool.getConnection();

    await connection.beginTransaction();

    const [rows] = await connection.execute(
      `
        SELECT id, status
        FROM reader_polls
        WHERE id = ?
        FOR UPDATE
      `,
      [id]
    );

    if (!rows.length) {
      await connection.rollback();
      return sendError(res, 404, 'Poll not found.');
    }

    if (rows[0].status === 'closed') {
      await connection.rollback();

      return sendError(res, 409, 'Poll is already closed.');
    }

    await connection.execute(
      `
        UPDATE reader_polls
        SET status = 'closed', updated_at = NOW()
        WHERE id = ?
      `,
      [id]
    );

    await connection.commit();

    await logActivity({
      userId: req.user.id,
      action: 'reader_poll.closed',
      entityType: 'reader_poll',
      entityId: id,
      meta: {},
      ip: req.ip
    });

    const poll = await getPollPayload(pool, id);

    return res.json({
      success: true,
      message: 'Reader poll closed successfully.',
      data: poll
    });
  } catch (error) {
    if (connection) {
      await connection.rollback();
    }

    console.error('Close reader poll error:', error);

    return sendError(res, 500, 'Unable to close reader poll.');
  } finally {
    if (connection) {
      connection.release();
    }
  }
};

/*
|--------------------------------------------------------------------------
| ADMIN: DELETE DRAFT POLL
|--------------------------------------------------------------------------
| Only draft polls without votes can be deleted.
|--------------------------------------------------------------------------
*/

export const deleteReaderPoll = async (req, res) => {
  let connection;

  try {
    const id = parseId(req.params.id);

    if (!id) {
      return sendError(res, 400, 'Invalid poll ID.');
    }

    connection = await pool.getConnection();

    await connection.beginTransaction();

    const [rows] = await connection.execute(
      `
        SELECT id, status, question
        FROM reader_polls
        WHERE id = ?
        FOR UPDATE
      `,
      [id]
    );

    if (!rows.length) {
      await connection.rollback();
      return sendError(res, 404, 'Poll not found.');
    }

    if (rows[0].status !== 'draft') {
      await connection.rollback();

      return sendError(
        res,
        409,
        'Only draft polls can be deleted.'
      );
    }

    const [voteRows] = await connection.execute(
      `
        SELECT COUNT(*) AS total
        FROM reader_poll_votes
        WHERE poll_id = ?
      `,
      [id]
    );

    if (Number(voteRows[0].total) > 0) {
      await connection.rollback();

      return sendError(
        res,
        409,
        'A poll with votes cannot be deleted.'
      );
    }

    await connection.execute(
      'DELETE FROM reader_polls WHERE id = ?',
      [id]
    );

    await connection.commit();

    await logActivity({
      userId: req.user.id,
      action: 'reader_poll.deleted',
      entityType: 'reader_poll',
      entityId: id,
      meta: {
        question: rows[0].question
      },
      ip: req.ip
    });

    return res.json({
      success: true,
      message: 'Draft poll deleted successfully.'
    });
  } catch (error) {
    if (connection) {
      await connection.rollback();
    }

    console.error('Delete reader poll error:', error);

    return sendError(res, 500, 'Unable to delete reader poll.');
  } finally {
    if (connection) {
      connection.release();
    }
  }
};

/*
|--------------------------------------------------------------------------
| PUBLIC: GET ACTIVE POLL AND RESULTS
|--------------------------------------------------------------------------
*/

export const getPublicActivePoll = async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `
        SELECT id
        FROM reader_polls
        WHERE status = 'active'
        LIMIT 1
      `
    );

    if (!rows.length) {
      return res.json({
        success: true,
        data: {
          poll: null
        }
      });
    }

    const voterHash = getVoterHash(req, res);

    const poll = await getPollPayload(
      pool,
      rows[0].id,
      voterHash
    );

    return res.json({
      success: true,
      data: {
        poll
      }
    });
  } catch (error) {
    console.error('Get public active poll error:', error);

    return sendError(res, 500, 'Unable to load reader poll.');
  }
};

/*
|--------------------------------------------------------------------------
| PUBLIC: SUBMIT VOTE
|--------------------------------------------------------------------------
*/

export const submitReaderPollVote = async (req, res) => {
  let connection;

  try {
    const optionId = parseId(req.body?.option_id);

    if (!optionId) {
      return sendError(res, 400, 'A valid option_id is required.');
    }

    const voterHash = getVoterHash(req, res);

    connection = await pool.getConnection();

    await connection.beginTransaction();

    const [pollRows] = await connection.execute(
      `
        SELECT id
        FROM reader_polls
        WHERE status = 'active'
        LIMIT 1
        FOR UPDATE
      `
    );

    if (!pollRows.length) {
      await connection.rollback();

      return sendError(res, 404, 'There is no active reader poll.');
    }

    const pollId = pollRows[0].id;

    const [optionRows] = await connection.execute(
      `
        SELECT id
        FROM reader_poll_options
        WHERE id = ?
          AND poll_id = ?
        LIMIT 1
      `,
      [optionId, pollId]
    );

    if (!optionRows.length) {
      await connection.rollback();

      return sendError(
        res,
        400,
        'Selected option does not belong to the active poll.'
      );
    }

    const [existingVotes] = await connection.execute(
      `
        SELECT option_id
        FROM reader_poll_votes
        WHERE poll_id = ?
          AND voter_hash = ?
        LIMIT 1
      `,
      [pollId, voterHash]
    );

    if (existingVotes.length) {
      await connection.rollback();

      const poll = await getPollPayload(
        pool,
        pollId,
        voterHash
      );

      return res.status(409).json({
        success: false,
        message: 'You have already voted in this poll.',
        data: {
          poll
        }
      });
    }

    await connection.execute(
      `
        INSERT INTO reader_poll_votes (
          poll_id,
          option_id,
          voter_hash,
          created_at
        )
        VALUES (?, ?, ?, NOW())
      `,
      [
        pollId,
        optionId,
        voterHash
      ]
    );

    await connection.commit();

    const poll = await getPollPayload(
      pool,
      pollId,
      voterHash
    );

    return res.status(201).json({
      success: true,
      message: 'Your vote has been recorded.',
      data: {
        poll
      }
    });
  } catch (error) {
    if (connection) {
      await connection.rollback();
    }

    // The unique key also protects against simultaneous duplicate votes.
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        success: false,
        message: 'You have already voted in this poll.'
      });
    }

    console.error('Submit reader poll vote error:', error);

    return sendError(res, 500, 'Unable to submit your vote.');
  } finally {
    if (connection) {
      connection.release();
    }
  }
};