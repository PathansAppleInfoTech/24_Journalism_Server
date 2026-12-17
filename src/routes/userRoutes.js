import { Router } from 'express';

import {
  authorize,
} from '../middleware/auth.js';

import {
  requirePermission,
} from '../middleware/requirePermission.js';

import {
  getUsers,
  getUser,
  createUser,
  updateUser,
  updateUserRole,
  updateUserStatus,
  resetUserPassword,
  getUserPermissions,
  updateUserPermissions,
} from '../controllers/userController.js';

const router = Router();

// List users.
router.get(
  '/',
  authorize('super_admin', 'admin'),
  requirePermission('users.view'),
  getUsers
);

// Create user.
router.post(
  '/',
  authorize('super_admin', 'admin'),
  requirePermission('users.create'),
  createUser
);

// Individual permissions.
router.get(
  '/:id/permissions',
  authorize('super_admin'),
  requirePermission('users.manage_permissions'),
  getUserPermissions
);

router.put(
  '/:id/permissions',
  authorize('super_admin'),
  requirePermission('users.manage_permissions'),
  updateUserPermissions
);

// Account status.
router.patch(
  '/:id/status',
  authorize('super_admin', 'admin'),
  requirePermission('users.manage_status'),
  updateUserStatus
);

// Role changes.
router.patch(
  '/:id/role',
  authorize('super_admin'),
  requirePermission('users.change_role'),
  updateUserRole
);

// Password reset.
router.patch(
  '/:id/password',
  authorize('super_admin'),
  requirePermission('users.reset_password'),
  resetUserPassword
);

// Get individual user.
router.get(
  '/:id',
  authorize('super_admin', 'admin'),
  requirePermission('users.view'),
  getUser
);

// Update user profile.
router.patch(
  '/:id',
  authorize('super_admin', 'admin'),
  requirePermission('users.update'),
  updateUser
);

export default router;