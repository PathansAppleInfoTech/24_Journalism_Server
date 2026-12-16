import dotenv from 'dotenv';
dotenv.config();

import bcrypt from 'bcryptjs';
import db from '../config/db.js';

async function createSuperAdmin() {
  let connection;

  try {
    const name = process.env.ADMIN_NAME?.trim();
    const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD;

    if (!name || !email || !password) {
      throw new Error(
        'ADMIN_NAME, ADMIN_EMAIL and ADMIN_PASSWORD are required.'
      );
    }

    if (password.length < 12) {
      throw new Error('Password must contain at least 12 characters.');
    }

    connection = await db.getConnection();
    await connection.beginTransaction();

    // Create default roles if they do not already exist.
    const roles = [
      ['super_admin', 'Super Administrator'],
      ['admin', 'Administrator'],
      ['editor', 'Editor'],
      ['reporter', 'Reporter']
    ];

    for (const [roleName, label] of roles) {
      await connection.query(
        `INSERT INTO roles (name, label)
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE label = ?`,
        [roleName, label, label]
      );
    }

    // Find Super Admin role ID.
    const [roleRows] = await connection.query(
      'SELECT id FROM roles WHERE name = ? LIMIT 1',
      ['super_admin']
    );

    if (!roleRows.length) {
      throw new Error('Super Admin role could not be created.');
    }

    const roleId = roleRows[0].id;

    // Check whether the administrator already exists.
    const [existingUsers] = await connection.query(
      'SELECT id FROM users WHERE email = ? LIMIT 1',
      [email]
    );

    if (existingUsers.length) {
      throw new Error('An account with this email already exists.');
    }

    const passwordHash = await bcrypt.hash(password, 12);

    // Create Super Admin using role_id.
    await connection.query(
      `INSERT INTO users (
        name,
        email,
        password_hash,
        designation,
        is_active,
        role_id,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, TRUE, ?, NOW(), NOW())`,
      [
        name,
        email,
        passwordHash,
        'Super Administrator',
        roleId
      ]
    );

    await connection.commit();

    console.log('===================================');
    console.log('SUPER ADMIN CREATED SUCCESSFULLY');
    console.log('===================================');
    console.log(`Name: ${name}`);
    console.log(`Email: ${email}`);
    console.log('Role: super_admin');
    console.log('===================================');

  } catch (error) {
    if (connection) {
      await connection.rollback();
    }

    console.error('Admin creation failed:', error.message);
    process.exitCode = 1;

  } finally {
    if (connection) {
      connection.release();
    }

    await db.end();
  }
}

createSuperAdmin();