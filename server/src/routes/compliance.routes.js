import { Router } from 'express';
import {
  unsubscribeMarketing,
  getMarketingPreferences,
  updateMarketingPreferences,
  recordPrivacyConsent,
  reviewParentalConsent,
  withdrawParentalConsent,
  getAdminParentalConsents,
} from '../controllers/compliance.controller.js';
import { authenticate } from '../middlewares/auth.js';
import { requireAdmin } from '../middlewares/rbac.js';
import { apiLimiter, authLimiter } from '../middlewares/rateLimiter.js';

const router = Router();

// CAN-SPAM Unsubscribe (public, signed token, supports both GET link & POST List-Unsubscribe-Post)
router.get('/unsubscribe', apiLimiter, unsubscribeMarketing);
router.post('/unsubscribe', apiLimiter, unsubscribeMarketing);

// Authenticated Customer Marketing Preferences
router.get('/marketing-preferences', authenticate, getMarketingPreferences);
router.put('/marketing-preferences', authenticate, updateMarketingPreferences);

// Privacy / Analytics Consent Log
router.post('/privacy-consent', apiLimiter, recordPrivacyConsent);

// DPDP Parental / Legal Guardian Consent Review & Withdrawal (token-based)
router.get('/parental-consent/review', authLimiter, reviewParentalConsent);
router.post('/parental-consent/withdraw', authLimiter, withdrawParentalConsent);

// Admin-only Compliance Overview (Front Desk strictly excluded)
router.get('/admin/parental-consents', authenticate, requireAdmin, getAdminParentalConsents);

export default router;
