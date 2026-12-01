import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import ParentalConsent from '../models/ParentalConsent.js';
import ConsentRecord from '../models/ConsentRecord.js';
import MarketingSuppression from '../models/MarketingSuppression.js';
import ActivityLog from '../models/ActivityLog.js';
import { verifyUnsubscribeToken } from '../utils/unsubscribeToken.js';

async function getOptionalAuthUser(req) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET || 'nexus_gaming_lounge_secret_fallback'
    );
    return await User.findById(decoded.id).select('_id name role');
  } catch {
    return null;
  }
}

/**
 * GET /api/compliance/unsubscribe?token=...
 * POST /api/compliance/unsubscribe (One-Click List-Unsubscribe-Post)
 * Public endpoint: does not require login. Uses signed HMAC token bound to email.
 */
export const unsubscribeMarketing = async (req, res) => {
  try {
    const token = req.query.token || req.body?.token;
    const verification = verifyUnsubscribeToken(token);
    if (!verification.valid) {
      return res.status(400).json({
        success: false,
        message: 'This unsubscribe link is invalid or has expired.',
      });
    }

    const email = verification.email;
    const source = req.method === 'POST' ? 'ONE_CLICK_UNSUBSCRIBE' : 'LINK_UNSUBSCRIBE';

    const user = await User.findOne({ email });
    if (user) {
      user.marketingOptIn = false;
      user.marketingOptInUpdatedAt = new Date();
      await user.save();
    }

    await MarketingSuppression.findOneAndUpdate(
      { email },
      {
        $set: {
          email,
          userId: user?._id || null,
          suppressed: true,
          source,
          unsubscribedAt: new Date(),
        },
      },
      { upsert: true, new: true }
    );

    await ConsentRecord.create({
      consentType: 'MARKETING_EMAIL',
      userId: user?._id || null,
      marketingConsent: false,
      action: 'WITHDRAWN',
      source,
    });

    await ActivityLog.create({
      userId: user?._id || null,
      userName: user?.name || email,
      userRole: user?.role || 'customer',
      action: 'MARKETING_EMAIL_UNSUBSCRIBED',
      category: 'COMPLIANCE',
      details: { email, source },
      ipAddress: req.ip || '127.0.0.1',
    });

    return res.status(200).json({
      success: true,
      message: 'You have been unsubscribed from NOAH GAMING promotional and marketing emails. Essential booking, payment receipt, and security OTP emails are unaffected.',
      data: { email, unsubscribed: true },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to process unsubscribe request.' });
  }
};

/**
 * GET /api/compliance/marketing-preferences
 * Authenticated user checks their marketing email opt-in status.
 */
export const getMarketingPreferences = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select('email marketingOptIn marketingOptInUpdatedAt');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    const suppressed = await MarketingSuppression.findOne({ email: user.email, suppressed: true });

    return res.status(200).json({
      success: true,
      data: {
        marketingOptIn: Boolean(user.marketingOptIn) && !suppressed,
        marketingOptInUpdatedAt: user.marketingOptInUpdatedAt,
        suppressed: Boolean(suppressed),
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to load marketing preferences.' });
  }
};

/**
 * PUT /api/compliance/marketing-preferences
 * Affirmative opt-in or opt-out from customer profile.
 */
export const updateMarketingPreferences = async (req, res) => {
  try {
    const optIn = req.body.marketingOptIn === true;
    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    user.marketingOptIn = optIn;
    user.marketingOptInUpdatedAt = new Date();
    await user.save();

    if (optIn) {
      await MarketingSuppression.findOneAndUpdate(
        { email: user.email },
        {
          $set: {
            email: user.email,
            userId: user._id,
            suppressed: false,
            source: 'PROFILE_PREFERENCE',
            resubscribedAt: new Date(),
          },
        },
        { upsert: true }
      );
    } else {
      await MarketingSuppression.findOneAndUpdate(
        { email: user.email },
        {
          $set: {
            email: user.email,
            userId: user._id,
            suppressed: true,
            source: 'PROFILE_PREFERENCE',
            unsubscribedAt: new Date(),
          },
        },
        { upsert: true }
      );
    }

    await ConsentRecord.create({
      consentType: 'MARKETING_EMAIL',
      userId: user._id,
      marketingConsent: optIn,
      action: optIn ? 'GRANTED' : 'WITHDRAWN',
      source: 'PROFILE_PREFERENCE',
    });

    await ActivityLog.create({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: optIn ? 'MARKETING_EMAIL_RESUBSCRIBED' : 'MARKETING_EMAIL_UNSUBSCRIBED',
      category: 'COMPLIANCE',
      details: { email: user.email, marketingOptIn: optIn },
      ipAddress: req.ip || '127.0.0.1',
    });

    return res.status(200).json({
      success: true,
      message: optIn
        ? 'Marketing email preferences updated: opted in.'
        : 'You have been unsubscribed from marketing emails.',
      data: { marketingOptIn: optIn },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update marketing preferences.' });
  }
};

/**
 * POST /api/compliance/privacy-consent
 * Stores auditable analytics / session replay consent choice (default disabled).
 */
export const recordPrivacyConsent = async (req, res) => {
  try {
    const analyticsConsent = req.body.analyticsConsent === true;
    const sessionReplayConsent = req.body.sessionReplayConsent === true;
    const action = req.body.action && ['GRANTED', 'DECLINED', 'WITHDRAWN', 'UPDATED'].includes(req.body.action)
      ? req.body.action
      : analyticsConsent || sessionReplayConsent
      ? 'GRANTED'
      : 'DECLINED';

    const authUser = await getOptionalAuthUser(req);
    const visitorRaw = String(req.body.visitorId || req.ip || 'anonymous');
    const visitorKeyHash = crypto.createHash('sha256').update(visitorRaw).digest('hex');

    await ConsentRecord.create({
      consentType: 'ANALYTICS_PRIVACY',
      userId: authUser?._id || null,
      visitorKeyHash,
      essential: true,
      analyticsConsent,
      sessionReplayConsent,
      action,
      source: 'PRIVACY_BANNER',
    });

    if (authUser) {
      await ActivityLog.create({
        userId: authUser._id,
        userName: authUser.name,
        userRole: authUser.role,
        action: 'ANALYTICS_CONSENT_UPDATED',
        category: 'COMPLIANCE',
        details: { analyticsConsent, sessionReplayConsent, action },
        ipAddress: req.ip || '127.0.0.1',
      });
    }

    return res.status(200).json({
      success: true,
      data: {
        essential: true,
        analyticsConsent,
        sessionReplayConsent,
        action,
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to record privacy preferences.' });
  }
};

/**
 * GET /api/compliance/parental-consent/review?token=...
 * Public guardian review endpoint (requires valid signed/hashed consent token).
 */
export const reviewParentalConsent = async (req, res) => {
  try {
    const rawToken = String(req.query.token || '').trim();
    if (!rawToken || !/^[a-f0-9]{64}$/i.test(rawToken)) {
      return res.status(400).json({ success: false, message: 'Invalid parental consent token.' });
    }

    const tokenHash = ParentalConsent.hashConsentToken(rawToken);
    const record = await ParentalConsent.findOne({ consentTokenHash: tokenHash });
    if (!record) {
      return res.status(404).json({ success: false, message: 'Parental consent request not found.' });
    }

    if (record.consentTokenExpiresAt && new Date() > new Date(record.consentTokenExpiresAt)) {
      return res.status(400).json({ success: false, message: 'Parental consent link has expired.' });
    }

    const providerConfigured = Boolean(process.env.DPDP_PARENTAL_VERIFICATION_PROVIDER?.trim());

    return res.status(200).json({
      success: true,
      data: {
        minorName: record.minorName,
        parentName: record.parentName,
        relationship: record.relationship,
        status: record.status,
        providerConfigured,
        providerName: record.providerName,
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to load parental consent request.' });
  }
};

/**
 * POST /api/compliance/parental-consent/withdraw
 * Allows a parent/guardian with the consent token to withdraw/reject consent at any time.
 */
export const withdrawParentalConsent = async (req, res) => {
  try {
    const rawToken = String(req.body?.token || '').trim();
    if (!rawToken || !/^[a-f0-9]{64}$/i.test(rawToken)) {
      return res.status(400).json({ success: false, message: 'Invalid parental consent token.' });
    }

    const tokenHash = ParentalConsent.hashConsentToken(rawToken);
    const record = await ParentalConsent.findOne({ consentTokenHash: tokenHash });
    if (!record) {
      return res.status(404).json({ success: false, message: 'Parental consent request not found.' });
    }

    record.status = 'WITHDRAWN';
    record.withdrawnAt = new Date();
    record.auditTrail.push({
      action: 'CONSENT_WITHDRAWN_BY_GUARDIAN',
      actorRole: 'parent_guardian',
      timestamp: new Date(),
      note: 'Consent withdrawn via guardian verification link',
    });
    await record.save();

    await User.findByIdAndUpdate(record.userId, {
      $set: {
        accountStatus: 'DEACTIVATED',
        isActive: false,
        'ageVerification.status': 'CONSENT_WITHDRAWN',
      },
    });

    await ConsentRecord.create({
      consentType: 'PARENTAL_CONSENT',
      userId: record.userId,
      action: 'WITHDRAWN',
      source: 'GUARDIAN_LINK',
    });

    await ActivityLog.create({
      userId: record.userId,
      userName: record.minorName,
      userRole: 'customer',
      action: 'PARENTAL_CONSENT_WITHDRAWN',
      category: 'COMPLIANCE',
      details: { parentEmail: record.parentEmail },
      ipAddress: req.ip || '127.0.0.1',
    });

    return res.status(200).json({
      success: true,
      message: 'Parental consent has been withdrawn and the minor account has been deactivated.',
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to withdraw parental consent.' });
  }
};

/**
 * GET /api/compliance/admin/parental-consents
 * Admin-only: lists parental consent records. Front Desk is strictly blocked.
 */
export const getAdminParentalConsents = async (req, res) => {
  try {
    const records = await ParentalConsent.find({})
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return res.status(200).json({ success: true, data: { records } });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch parental consent records.' });
  }
};
