import { Router } from 'express';

import {
    getAdminSettings,
    getAdminSettingsByGroup,
    updateSiteSetting,
    bulkUpdateSiteSettings,
    deleteSiteSetting
} from '../controllers/siteSettingsController.js';

import { requirePermission } from '../middleware/requirePermission.js';

const router = Router();

router.get(
    '/',
    requirePermission('settings.view'),
    getAdminSettings
);

router.get(
    '/group/:group',
    requirePermission('settings.view'),
    getAdminSettingsByGroup
);

router.put(
    '/bulk',
    requirePermission('settings.update'),
    bulkUpdateSiteSettings
);

router.put(
    '/:key',
    requirePermission('settings.update'),
    updateSiteSetting
);

router.delete(
    '/:key',
    requirePermission('settings.update'),
    deleteSiteSetting
);

export default router;