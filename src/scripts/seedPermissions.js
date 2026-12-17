import dotenv from 'dotenv';
dotenv.config();

import db from '../config/db.js';

const permissions = [
    ['dashboard.view', 'View dashboard'],

    ['users.view', 'View users'],
    ['users.create', 'Create users'],
    ['users.update', 'Update user profiles'],
    ['users.manage_status', 'Activate and deactivate users'],
    ['users.change_role', 'Change user roles'],
    ['users.reset_password', 'Reset user passwords'],
    ['users.manage_permissions', 'Manage individual user permissions'],

    ['roles.view', 'View roles'],
    ['roles.manage_permissions', 'Manage role permissions'],
    ['permissions.view', 'View permission catalogue'],

    ['articles.view', 'View articles'],
    ['articles.create', 'Create articles'],
    ['articles.update_own', 'Update own articles'],
    ['articles.update_any', 'Update any article'],
    ['articles.delete', 'Delete articles'],
    ['articles.publish', 'Publish articles'],
    ['articles.schedule', 'Schedule articles'],
    ['articles.review', 'Review articles'],

    ['categories.view', 'View categories'],
    ['categories.create', 'Create categories'],
    ['categories.update', 'Update categories'],
    ['categories.delete', 'Delete categories'],

    ['tags.view', 'View tags'],
    ['tags.create', 'Create tags'],
    ['tags.update', 'Update tags'],
    ['tags.delete', 'Delete tags'],

    ['media.view', 'View media library'],
    ['media.upload', 'Upload media'],
    ['media.delete', 'Delete media'],

    ['stories.view', 'View stories'],
    ['stories.create', 'Create stories'],
    ['stories.update', 'Update stories'],
    ['stories.delete', 'Delete stories'],
    ['stories.publish', 'Publish stories'],

    ['advertisements.view', 'View advertisements'],
    ['advertisements.create', 'Create advertisements'],
    ['advertisements.update', 'Update advertisements'],
    ['advertisements.delete', 'Delete advertisements'],

    ['comments.view', 'View comments'],
    ['comments.moderate', 'Moderate comments'],
    ['comments.delete', 'Delete comments'],

    ['newsletter.view', 'View newsletter subscribers'],
    ['newsletter.export', 'Export newsletter subscribers'],
    ['newsletter.delete', 'Delete newsletter subscribers'],

    ['contacts.view', 'View contact messages'],
    ['contacts.update', 'Update contact messages'],
    ['contacts.delete', 'Delete contact messages'],

    ['settings.view', 'View website settings'],
    ['settings.update', 'Update website settings'],

    ['activity.view', 'View activity logs'],
];

// Default access for each role.
const rolePermissions = {
    super_admin: permissions.map(([key]) => key),

    admin: [
        'dashboard.view',

        'users.view',
        'users.create',
        'users.update',
        'users.manage_status',

        'roles.view',

        'articles.view',
        'articles.create',
        'articles.update_any',
        'articles.delete',
        'articles.publish',
        'articles.schedule',
        'articles.review',

        'categories.view',
        'categories.create',
        'categories.update',
        'categories.delete',

        'tags.view',
        'tags.create',
        'tags.update',
        'tags.delete',

        'media.view',
        'media.upload',
        'media.delete',
        'media.update',

        'stories.view',
        'stories.create',
        'stories.update',
        'stories.delete',
        'stories.publish',

        'advertisements.view',
        'advertisements.create',
        'advertisements.update',
        'advertisements.delete',

        'comments.view',
        'comments.moderate',
        'comments.delete',

        'newsletter.view',
        'newsletter.export',

        'contacts.view',
        'contacts.update',
        'contacts.delete',

        'settings.view',
        'activity.view',
    ],

    editor: [
        'dashboard.view',

        'articles.view',
        'articles.create',
        'articles.update_any',
        'articles.publish',
        'articles.schedule',
        'articles.review',

        'categories.view',
        'tags.view',

        'media.view',
        'media.upload',
        'media.update',

        'stories.view',
        'stories.create',
        'stories.update',
        'stories.publish',

        'advertisements.view',

        'comments.view',
        'comments.moderate',
        'newsletter.view',
        'contacts.view',
    ],

    reporter: [
        'dashboard.view',
        'articles.view',
        'articles.create',
        'articles.update_own',
        'categories.view',
        'tags.view',
        'media.view',
        'media.upload',
    ],
};

async function seedPermissions() {
    try {
        console.log('Starting permission setup...');

        const roles = [
            ['super_admin', 'Super Administrator'],
            ['admin', 'Administrator'],
            ['editor', 'Editor'],
            ['reporter', 'Reporter'],
        ];

        // Make sure all standard roles exist.
        for (const [name, label] of roles) {
            await db.query(
                `INSERT INTO roles (name, label)
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE label = ?`,
                [name, label, label]
            );
        }

        // Insert permission definitions.
        for (const [key, label] of permissions) {
            await db.query(
                `INSERT INTO permissions (\`key\`, label)
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE label = ?`,
                [key, label, label]
            );
        }

        const [roleRows] = await db.query(
            'SELECT id, name FROM roles'
        );

        const [permissionRows] = await db.query(
            'SELECT id, `key` FROM permissions'
        );

        const roleIdMap = new Map(
            roleRows.map((role) => [role.name, role.id])
        );

        const permissionIdMap = new Map(
            permissionRows.map((permission) => [
                permission.key,
                permission.id,
            ])
        );

        // Add default role-permission assignments.
        for (const [roleName, keys] of Object.entries(rolePermissions)) {
            const roleId = roleIdMap.get(roleName);

            if (!roleId) {
                throw new Error(`Role ${roleName} not found.`);
            }

            for (const key of keys) {
                const permissionId = permissionIdMap.get(key);

                if (!permissionId) {
                    throw new Error(`Permission ${key} not found.`);
                }

                await db.query(
                    `INSERT IGNORE INTO role_permissions
           (role_id, permission_id)
           VALUES (?, ?)`,
                    [roleId, permissionId]
                );
            }

            console.log(`Permissions assigned: ${roleName}`);
        }

        console.log('----------------------------------');
        console.log('Permission setup completed.');
        console.log(`Permissions configured: ${permissions.length}`);
        console.log('Roles configured: 4');
        console.log('----------------------------------');

    } catch (error) {
        console.error('Permission setup failed:', error.message);
        process.exitCode = 1;

    } finally {
        await db.end();
    }
}

seedPermissions();