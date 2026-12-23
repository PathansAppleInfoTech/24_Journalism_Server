import { Router } from 'express';

import {
    authenticate,
    authorize,
} from '../middleware/auth.js';

import {
    requirePermission,
} from '../middleware/requirePermission.js';

import {
    getDashboardOverview,
} from '../controllers/dashboardController.js';

import {
    getRoles,
    getPermissions,
    getRolePermissions,
    updateRolePermissions,
} from '../controllers/userController.js';

import userRoutes from './userRoutes.js';
import categoryRoutes from './categoryRoutes.js';
import tagRoutes from './tagRoutes.js';
import articleTagRoutes from './articleTagRoutes.js';
import mediaRoutes from './mediaRoutes.js';
import articleRoutes from './articleRoutes.js';
import storyRoutes from './storyRoutes.js';
import advertisementRoutes from './advertisementRoutes.js';
import commentRoutes from './commentRoutes.js';
import contactMessageRoutes from './contactMessageRoutes.js';
import siteSettingsRoutes from './siteSettingsRoutes.js';
import activityLogRoutes from './activityLogRoutes.js';
import readerPollRoutes from './readerPollRoutes.js';
import articleAnalyticsRoutes from './articleAnalyticsRoutes.js';

const router = Router();

router.use(authenticate);

// Dashboard.
router.get(
    '/dashboard',
    requirePermission('dashboard.view'),
    getDashboardOverview
);

// Users.
router.use('/users', userRoutes);

// Roles.
router.get(
    '/roles',
    authorize('super_admin', 'admin'),
    requirePermission('roles.view'),
    getRoles
);

router.get(
    '/roles/:id/permissions',
    authorize('super_admin'),
    requirePermission('roles.view'),
    getRolePermissions
);

router.put(
    '/roles/:id/permissions',
    authorize('super_admin'),
    requirePermission('roles.manage_permissions'),
    updateRolePermissions
);

// Permission catalogue.
router.get(
    '/permissions',
    authorize('super_admin'),
    requirePermission('permissions.view'),
    getPermissions
);

// Categories.
router.use('/categories', categoryRoutes);

// Tags.
router.use('/tags', tagRoutes);

// Media.
router.use('/media', mediaRoutes);

// Article tags must be mounted before general article routes.
router.use('/article-tags', articleTagRoutes);

// Article management.
router.use('/articles', articleRoutes);

// Stories.
router.use('/stories', storyRoutes);

// Advertisements.
router.use('/advertisements', advertisementRoutes);

router.use('/comments', commentRoutes);

router.use('/contact-messages', contactMessageRoutes);

router.use('/settings', siteSettingsRoutes);

router.use('/activity-logs', activityLogRoutes);

router.use('/reader-polls', readerPollRoutes);

router.use('/article-analytics', articleAnalyticsRoutes);


export default router;