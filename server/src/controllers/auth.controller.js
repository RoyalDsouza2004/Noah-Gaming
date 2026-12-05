import crypto from 'crypto';
import User from '../models/User.js';
import OtpVerification from '../models/OtpVerification.js';
import AdminAssistanceRequest from '../models/AdminAssistanceRequest.js';
import OtpAuditLog from '../models/OtpAuditLog.js';
import ActivityLog from '../models/ActivityLog.js';
import TrustedDevice from '../models/TrustedDevice.js';
import ParentalConsent from '../models/ParentalConsent.js';
import ConsentRecord from '../models/ConsentRecord.js';
import {
  getTrustedDeviceTokenFromRequest,
  validateAndRotateTrustedDevice,
  issueTrustedDevice,
  revokeAllTrustedDevicesForUser,
  clearTrustedDeviceCookie,
} from '../services/trustedDevice.service.js';
import {
  createAuthSession,
  refreshAuthSession,
  revokeCurrentSession,
  revokeAllUserSessions,
} from '../services/sessionAuth.service.js';
import jwt from 'jsonwebtoken';
import { ROLES } from '../config/constants.js';
import {
  sendWelcomeEmail,
  sendPasswordResetEmail,
  sendPasswordResetConfirmationEmail,
  sendOtpEmail,
  sendParentalConsentRequestEmail,
} from '../services/email.service.js';
import { parseAndValidateDob, calculateAgeFromDob } from '../utils/ageVerification.js';
import { getFrontendUrl, getPasswordResetUrl } from '../utils/url.js';
import {
  normalizePhone,
  isValidIndianPhone,
  normalizeEmail,
  isValidEmail,
  isPlaceholderEmail,
} from '../utils/validators.js';

export function maskEmail(email) {
  if (!email || typeof email !== 'string' || !email.includes('@')) return 'your registered email';
  const [local, domain] = email.trim().toLowerCase().split('@');
  if (local.length <= 1) return `*@${domain}`;
  if (local.length === 2) return `${local[0]}***@${domain}`;
  if (local.length <= 4) return `${local.slice(0, 2)}***@${domain}`;
  return `${local.slice(0, 3)}***@${domain}`;
}

function maskPhone(phone) {
  if (!phone || phone.length < 4) return 'XXXXXX';
  return `XXXXXX${phone.slice(-4)}`;
}

// Register Customer
export const register = async (req, res) => {
  try {
    const {
      name,
      email,
      phone,
      password,
      dateOfBirth,
      parentName,
      parentEmail,
      parentRelationship = 'PARENT',
      marketingOptIn = false,
    } = req.body;
    const cleanPhone = phone ? phone.trim().replace(/\D/g, '') : '';
    const cleanEmail = email ? email.toLowerCase().trim() : '';

    // Server-side Date of Birth & Age Verification (never trust client-computed age)
    const dobCheck = parseAndValidateDob(dateOfBirth);
    if (!dobCheck.valid) {
      return res.status(400).json({
        success: false,
        message: dobCheck.error,
      });
    }

    const isMinor = dobCheck.isMinor;
    const cleanParentName = parentName ? String(parentName).trim() : '';
    const cleanParentEmail = parentEmail ? String(parentEmail).trim().toLowerCase() : '';
    const cleanRelationship =
      String(parentRelationship).toUpperCase() === 'LEGAL_GUARDIAN' ? 'LEGAL_GUARDIAN' : 'PARENT';

    if (isMinor) {
      if (!cleanParentName || cleanParentName.length < 2) {
        return res.status(400).json({
          success: false,
          requiresParentalConsent: true,
          message: 'Users under 18 require Parent / Legal Guardian full name for DPDP consent verification.',
        });
      }
      if (!cleanParentEmail || !isValidEmail(cleanParentEmail)) {
        return res.status(400).json({
          success: false,
          requiresParentalConsent: true,
          message: 'Please provide a valid Parent / Legal Guardian email address.',
        });
      }
      if (cleanParentEmail === cleanEmail) {
        return res.status(400).json({
          success: false,
          requiresParentalConsent: true,
          message: 'Parent / Legal Guardian email must be different from the minor applicant email.',
        });
      }
    }

    // Check if phone already exists
    if (cleanPhone) {
      const existingPhone = await User.findOne({ phone: cleanPhone });
      if (existingPhone) {
        if (existingPhone.accountType === 'GUEST' || existingPhone.isGuest) {
          // Invalidate previous conversion OTPs
          await OtpVerification.updateMany(
            { userId: existingPhone._id, purpose: 'GUEST_CONVERSION', used: false },
            { used: true }
          );

          // Generate secure 6-digit conversion OTP and store SHA-256 hash
          const challengeId = crypto.randomBytes(32).toString('hex');
          const otpCode = OtpVerification.generateNumericOtp();
          const otpHash = OtpVerification.hashOtp(otpCode);
          const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes
          const resendAvailableAt = new Date(Date.now() + 60 * 1000); // 60s cooldown

          const targetEmail = existingPhone.email || cleanEmail;

          let emailDeliveryStatus = 'PENDING';
          let emailDeliveryError = '';
          try {
            const emailResult = await sendOtpEmail({
              email: targetEmail,
              name: existingPhone.name,
              otp: otpCode,
              purpose: 'GUEST_CONVERSION',
              expiresMinutes: 5,
            });
            if (emailResult.success) {
              emailDeliveryStatus = 'ACCEPTED';
            } else if (emailResult.notConfigured) {
              emailDeliveryStatus = 'NOT_CONFIGURED';
              emailDeliveryError = emailResult.message || 'Email service not configured on server';
            } else {
              emailDeliveryStatus = 'FAILED';
              emailDeliveryError = emailResult.error || emailResult.reason || 'Failed to dispatch email';
            }
          } catch (e) {
            emailDeliveryStatus = 'FAILED';
            emailDeliveryError = e.message;
          }

          await OtpVerification.create({
            userId: existingPhone._id,
            email: targetEmail,
            phone: existingPhone.phone,
            userName: existingPhone.name,
            otpHash,
            purpose: 'GUEST_CONVERSION',
            challengeId,
            expiresAt,
            resendAvailableAt,
            attempts: 0,
            maxAttempts: 5,
            emailDeliveryStatus,
            emailDeliveryError,
            status: 'PENDING',
          });

          return res.status(200).json({
            success: true,
            requiresConversion: true,
            isGuestAccount: true,
            message: emailDeliveryStatus === 'ACCEPTED'
              ? `An existing guest gaming profile was found for ${cleanPhone}! Enter the verification code sent to your email to claim your profile, booking history, and receipts.`
              : 'An existing guest gaming profile was found, but email delivery is restricted. If you do not receive the email, you can request Admin Assistance.',
            data: {
              challengeId,
              userId: existingPhone._id,
              phone: existingPhone.phone,
              name: existingPhone.name,
              email: targetEmail,
              maskedPhone: maskPhone(cleanPhone),
              maskedEmail: maskEmail(targetEmail),
              emailDeliveryStatus,
              emailDeliveryError: emailDeliveryError || null,
              resendCooldownSeconds: 60,
              expiresInSeconds: 300,
            },
          });
        }

        if (existingPhone.accountStatus === 'PENDING_VERIFICATION') {
          // Unverified previous registration: reuse and re-issue verification challenge
          existingPhone.name = name.trim();
          existingPhone.email = cleanEmail;
          existingPhone.password = password;
          await existingPhone.save();
          return dispatchRegistrationChallenge(existingPhone, req, res);
        }

        return res.status(409).json({
          success: false,
          message: 'An account with this mobile number already exists.',
        });
      }
    }

    // Check if email already registered
    if (cleanEmail) {
      const existingEmail = await User.findOne({ email: cleanEmail });
      if (existingEmail) {
        if (existingEmail.accountType === 'GUEST' || existingEmail.isGuest) {
          // Invalidate previous conversion OTPs
          await OtpVerification.updateMany(
            { userId: existingEmail._id, purpose: 'GUEST_CONVERSION', used: false },
            { used: true }
          );

          const challengeId = crypto.randomBytes(32).toString('hex');
          const otpCode = OtpVerification.generateNumericOtp();
          const otpHash = OtpVerification.hashOtp(otpCode);
          const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
          const resendAvailableAt = new Date(Date.now() + 60 * 1000);

          let emailDeliveryStatus = 'PENDING';
          let emailDeliveryError = '';
          try {
            const emailResult = await sendOtpEmail({
              email: cleanEmail,
              name: existingEmail.name,
              otp: otpCode,
              purpose: 'GUEST_CONVERSION',
              expiresMinutes: 5,
            });
            if (emailResult.success) {
              emailDeliveryStatus = 'ACCEPTED';
            } else if (emailResult.notConfigured) {
              emailDeliveryStatus = 'NOT_CONFIGURED';
              emailDeliveryError = emailResult.message || 'Email service not configured on server';
            } else {
              emailDeliveryStatus = 'FAILED';
              emailDeliveryError = emailResult.error || emailResult.reason || 'Failed to dispatch email';
            }
          } catch (e) {
            emailDeliveryStatus = 'FAILED';
            emailDeliveryError = e.message;
          }

          await OtpVerification.create({
            userId: existingEmail._id,
            email: cleanEmail,
            phone: existingEmail.phone,
            userName: existingEmail.name,
            otpHash,
            purpose: 'GUEST_CONVERSION',
            challengeId,
            expiresAt,
            resendAvailableAt,
            attempts: 0,
            maxAttempts: 5,
            emailDeliveryStatus,
            emailDeliveryError,
            status: 'PENDING',
          });

          return res.status(200).json({
            success: true,
            requiresConversion: true,
            isGuestAccount: true,
            message: emailDeliveryStatus === 'ACCEPTED'
              ? `An existing guest gaming profile was found for ${cleanEmail}! Enter the verification code sent to your email to claim your profile, booking history, and receipts.`
              : 'An existing guest gaming profile was found, but email delivery is restricted. If you do not receive the email, you can request Admin Assistance.',
            data: {
              challengeId,
              userId: existingEmail._id,
              phone: existingEmail.phone,
              name: existingEmail.name,
              email: existingEmail.email,
              maskedPhone: maskPhone(existingEmail.phone),
              maskedEmail: maskEmail(cleanEmail),
              emailDeliveryStatus,
              emailDeliveryError: emailDeliveryError || null,
              resendCooldownSeconds: 60,
              expiresInSeconds: 300,
            },
          });
        }

        if (existingEmail.accountStatus === 'PENDING_VERIFICATION') {
          existingEmail.name = name.trim();
          existingEmail.phone = cleanPhone;
          existingEmail.password = password;
          await existingEmail.save();
          return dispatchRegistrationChallenge(existingEmail, req, res);
        }

        return res.status(409).json({
          success: false,
          message: 'An account with this email address already exists.',
        });
      }
    }

    const isAdultMarketingOptIn = !isMinor && (marketingOptIn === true || marketingOptIn === 'true');
    const user = new User({
      name: name.trim(),
      email: cleanEmail,
      phone: cleanPhone,
      password,
      dateOfBirth: dobCheck.dateOfBirth,
      ageVerification: {
        status: isMinor ? 'MINOR_PENDING_CONSENT' : 'ADULT_VERIFIED',
        verifiedAt: isMinor ? null : new Date(),
        method: isMinor ? 'NONE' : 'DOB_SELF_DECLARED',
      },
      marketingOptIn: isAdultMarketingOptIn,
      marketingOptInUpdatedAt: isAdultMarketingOptIn ? new Date() : null,
      role: ROLES.CUSTOMER,
      accountType: 'REGISTERED',
      accountStatus: isMinor ? 'PENDING_PARENTAL_CONSENT' : 'PENDING_VERIFICATION',
      isGuest: false,
      isActive: !isMinor,
      isEmailVerified: false,
      emailVerificationMethod: 'none',
    });

    await user.save();

    if (isAdultMarketingOptIn) {
      await ConsentRecord.create({
        consentType: 'MARKETING_EMAIL',
        userId: user._id,
        marketingConsent: true,
        action: 'GRANTED',
        source: 'REGISTRATION_OPT_IN',
      });
    }

    if (isMinor) {
      const providerName = process.env.DPDP_PARENTAL_VERIFICATION_PROVIDER?.trim() || 'NOT_CONFIGURED';
      const providerConfigured = providerName !== 'NOT_CONFIGURED';
      const rawConsentToken = ParentalConsent.generateConsentToken();
      const consentTokenHash = ParentalConsent.hashConsentToken(rawConsentToken);
      const consentTokenExpiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);

      await ParentalConsent.findOneAndUpdate(
        { userId: user._id },
        {
          $set: {
            userId: user._id,
            minorName: user.name,
            minorEmail: user.email,
            parentName: cleanParentName,
            parentEmail: cleanParentEmail,
            relationship: cleanRelationship,
            status: providerConfigured ? 'PENDING_VERIFICATION' : 'PENDING_PROVIDER',
            verificationMethod: providerConfigured ? 'EXTERNAL_DPDP_PROVIDER' : 'NONE',
            providerName,
            consentTokenHash,
            consentTokenExpiresAt,
          },
          $push: {
            auditTrail: {
              action: 'MINOR_REGISTRATION_SUBMITTED',
              actorRole: 'customer',
              timestamp: new Date(),
              note: providerConfigured
                ? `Awaiting verifiable guardian consent via ${providerName}`
                : 'Awaiting DPDP-compliant external guardian verification provider configuration',
            },
          },
        },
        { upsert: true, new: true }
      );

      await ConsentRecord.create({
        consentType: 'PARENTAL_CONSENT',
        userId: user._id,
        action: 'UPDATED',
        source: 'MINOR_REGISTRATION',
      });

      await ActivityLog.create({
        userId: user._id,
        userName: user.name,
        userRole: user.role,
        action: 'MINOR_REGISTRATION_PENDING_PARENTAL_CONSENT',
        category: 'COMPLIANCE',
        details: {
          parentEmail: cleanParentEmail,
          relationship: cleanRelationship,
          providerConfigured,
          providerName,
        },
        ipAddress: req.ip || '127.0.0.1',
      });

      sendParentalConsentRequestEmail({
        parentEmail: cleanParentEmail,
        parentName: cleanParentName,
        minorName: user.name,
        consentToken: rawConsentToken,
        providerConfigured,
      }).catch((err) => console.error('[Parental Consent Email Error]:', err.message));

      return res.status(202).json({
        success: true,
        requiresParentalConsent: true,
        providerConfigured,
        message: providerConfigured
          ? `Parental/legal guardian consent request sent to ${maskEmail(cleanParentEmail)}. Account remains inactive until verified.`
          : `Account saved in pending parental-consent state. Under Indian DPDP rules, an ordinary checkbox or email OTP is not sufficient to verify adult guardian identity, and no external DPDP guardian verification provider is currently configured. Your parent/guardian (${maskEmail(cleanParentEmail)}) has been sent a review/withdrawal link, and the account remains inactive until verifiable guardian consent is completed.`,
        data: {
          accountStatus: 'PENDING_PARENTAL_CONSENT',
          maskedParentEmail: maskEmail(cleanParentEmail),
          providerConfigured,
          providerName,
        },
      });
    }

    return dispatchRegistrationChallenge(user, req, res);
  } catch (err) {
    console.error('Registration Error:', err);
    res.status(500).json({
      success: false,
      message: 'Server error during registration. Please try again.',
      error: err.message,
    });
  }
};

// Helper: Dispatch Registration OTP Challenge & Audit
async function dispatchRegistrationChallenge(user, req, res) {
  // Invalidate previous registration challenges for this user
  await OtpVerification.updateMany(
    { userId: user._id, purpose: 'REGISTRATION', used: false },
    { used: true }
  );

  const otpCode = OtpVerification.generateNumericOtp();
  const challengeId = crypto.randomBytes(32).toString('hex');
  const otpHash = OtpVerification.hashOtp(otpCode);
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
  const resendAvailableAt = new Date(Date.now() + 60 * 1000);

  let emailDeliveryStatus = 'PENDING';
  let emailDeliveryError = '';
  try {
    const emailResult = await sendOtpEmail({
      email: user.email,
      name: user.name,
      otp: otpCode,
      purpose: 'REGISTRATION',
      expiresMinutes: 5,
    });

    if (emailResult.success) {
      emailDeliveryStatus = 'ACCEPTED';
    } else if (emailResult.notConfigured) {
      emailDeliveryStatus = 'NOT_CONFIGURED';
      emailDeliveryError = emailResult.message || 'Email service not configured on server';
    } else {
      emailDeliveryStatus = 'FAILED';
      emailDeliveryError = emailResult.error || emailResult.reason || 'Failed to dispatch email';
    }
  } catch (e) {
    emailDeliveryStatus = 'FAILED';
    emailDeliveryError = e.message;
  }

  await OtpVerification.create({
    userId: user._id,
    email: user.email,
    phone: user.phone,
    userName: user.name,
    otpHash,
    purpose: 'REGISTRATION',
    challengeId,
    expiresAt,
    resendAvailableAt,
    attempts: 0,
    maxAttempts: 5,
    emailDeliveryStatus,
    emailDeliveryError,
    status: 'PENDING',
  });

  await ActivityLog.create({
    userId: user._id,
    userName: user.name,
    userRole: user.role,
    action: 'USER_REGISTER_CHALLENGE_CREATED',
    category: 'AUTH',
    details: { email: user.email, phone: user.phone, challengeId, emailDeliveryStatus },
    ipAddress: req.ip || '127.0.0.1',
  });

  return res.status(200).json({
    success: true,
    requiresOtpVerification: true,
    purpose: 'REGISTRATION',
    message: 'Verification code dispatched to your registered email address.',
    data: {
      challengeId,
      maskedEmail: maskEmail(user.email),
      maskedPhone: maskPhone(user.phone),
      emailDeliveryStatus,
      emailDeliveryError: emailDeliveryError || null,
      resendCooldownSeconds: 60,
      expiresInSeconds: 300,
    },
  });
}

// Login User (supports login via email or mobile number)
export const login = async (req, res) => {
  try {
    const { identifier, password } = req.body; // identifier can be email or phone
    const rememberDevice =
      req.body.rememberDevice === true || req.body.rememberDevice === 'true';

    if (!identifier || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide both email/phone and password.',
      });
    }

    const cleanIdentifier = identifier.trim().toLowerCase();

    // Find user by either email or phone
    const user = await User.findOne({
      $or: [{ email: cleanIdentifier }, { phone: cleanIdentifier }],
    }).select('+password');

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials. Please verify your email/phone and password.',
      });
    }

    if (user.accountStatus === 'PENDING_PARENTAL_CONSENT') {
      return res.status(403).json({
        success: false,
        requiresParentalConsent: true,
        message: 'This account is pending verifiable parental/legal guardian consent and cannot be accessed yet.',
      });
    }

    if (!user.isActive) {
      return res.status(403).json({
        success: false,
        message: 'Your account has been deactivated. Please contact the administrator.',
      });
    }

    // Handle pending registration verification
    if (user.accountStatus === 'PENDING_VERIFICATION') {
      const isMatch = await user.comparePassword(password);
      if (!isMatch) {
        return res.status(401).json({
          success: false,
          message: 'Invalid credentials. Please verify your email/phone and password.',
        });
      }

      await OtpVerification.updateMany(
        { userId: user._id, purpose: 'REGISTRATION', used: false },
        { used: true }
      );

      const otpCode = OtpVerification.generateNumericOtp();
      const challengeId = crypto.randomBytes(32).toString('hex');
      const otpHash = OtpVerification.hashOtp(otpCode);
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
      const resendAvailableAt = new Date(Date.now() + 60 * 1000);

      let emailDeliveryStatus = 'PENDING';
      let emailDeliveryError = '';
      try {
        const emailResult = await sendOtpEmail({
          email: user.email,
          name: user.name,
          otp: otpCode,
          purpose: 'REGISTRATION',
          expiresMinutes: 5,
        });

        if (emailResult.success) {
          emailDeliveryStatus = 'ACCEPTED';
        } else if (emailResult.notConfigured) {
          emailDeliveryStatus = 'NOT_CONFIGURED';
          emailDeliveryError = emailResult.message || 'Email service not configured';
        } else {
          emailDeliveryStatus = 'FAILED';
          emailDeliveryError = emailResult.error || emailResult.reason || 'Failed to dispatch email';
        }
      } catch (e) {
        emailDeliveryStatus = 'FAILED';
        emailDeliveryError = e.message;
      }

      await OtpVerification.create({
        userId: user._id,
        email: user.email,
        phone: user.phone,
        userName: user.name,
        otpHash,
        purpose: 'REGISTRATION',
        challengeId,
        expiresAt,
        resendAvailableAt,
        attempts: 0,
        maxAttempts: 5,
        emailDeliveryStatus,
        emailDeliveryError,
        status: 'PENDING',
      });

      return res.status(200).json({
        success: true,
        requiresOtpVerification: true,
        purpose: 'REGISTRATION',
        message: 'Your registration is pending verification. Please enter the verification code or request Admin Assistance.',
        data: {
          challengeId,
          maskedEmail: maskEmail(user.email),
          maskedPhone: maskPhone(user.phone),
          emailDeliveryStatus,
          emailDeliveryError: emailDeliveryError || null,
          resendCooldownSeconds: 60,
          expiresInSeconds: 300,
        },
      });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials. Please verify your email/phone and password.',
      });
    }

    // Role-based 2FA Enforcement:
    // ADMIN and RECEPTIONIST authenticate via password-only (NO 2FA required)
    if (user.role === ROLES.ADMIN || user.role === ROLES.RECEPTIONIST) {
      user.lastLogin = new Date();
      await user.save();

      await ActivityLog.create({
        userId: user._id,
        userName: user.name,
        userRole: user.role,
        action: 'STAFF_LOGIN_SUCCESS',
        category: 'AUTH',
        details: { role: user.role, email: user.email },
        ipAddress: req.ip || '127.0.0.1',
      });

      const { token, session } = await createAuthSession(req, res, user);

      return res.status(200).json({
        success: true,
        message: `Login successful. Welcome back, ${user.name}!`,
        data: {
          token,
          user: user.toSafeObject(),
          session,
        },
      });
    }

    // CUSTOMER ACCOUNTS: Check trusted device only when "Remember this device" is checked
    if (rememberDevice && user.isActive && user.accountStatus === 'ACTIVE') {
      const trustedDevice = await validateAndRotateTrustedDevice(req, res, user);
      if (trustedDevice) {
        user.lastLogin = new Date();
        await user.save();

        await ActivityLog.create({
          userId: user._id,
          userName: user.name,
          userRole: user.role,
          action: 'CUSTOMER_LOGIN_TRUSTED_DEVICE',
          category: 'AUTH',
          details: {
            email: user.email,
            deviceId: trustedDevice._id,
            deviceName: trustedDevice.deviceName,
          },
          ipAddress: req.ip || '127.0.0.1',
        });

        const { token, session } = await createAuthSession(req, res, user);

        return res.status(200).json({
          success: true,
          message: `Welcome back, ${user.name}! Signed in on recognized device.`,
          data: {
            token,
            user: user.toSafeObject(),
            trustedDeviceUsed: true,
            session,
          },
        });
      }
    }

    // CUSTOMER ACCOUNTS: Mandatory Two-Factor Authentication via Real Email OTP
    // 1. Invalidate any existing active LOGIN_2FA challenges for this user
    await OtpVerification.updateMany(
      { userId: user._id, purpose: 'LOGIN_2FA', used: false },
      { used: true }
    );

    // 2. Generate secure 6-digit numeric OTP and challenge ID
    const otpCode = OtpVerification.generateNumericOtp();
    const challengeId = crypto.randomBytes(32).toString('hex');
    const otpHash = OtpVerification.hashOtp(otpCode);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes validity
    const resendAvailableAt = new Date(Date.now() + 60 * 1000); // 60s cooldown

    // 3. Dispatch real OTP email via Resend
    let emailDeliveryStatus = 'PENDING';
    let emailDeliveryError = '';
    try {
      const emailResult = await sendOtpEmail({
        email: user.email,
        name: user.name,
        otp: otpCode,
        purpose: 'LOGIN_2FA',
        expiresMinutes: 5,
      });

      if (emailResult.success) {
        emailDeliveryStatus = 'ACCEPTED';
      } else if (emailResult.notConfigured) {
        emailDeliveryStatus = 'NOT_CONFIGURED';
        emailDeliveryError = emailResult.message || 'Email service not configured';
      } else {
        emailDeliveryStatus = 'FAILED';
        emailDeliveryError = emailResult.error || emailResult.reason || 'Failed to dispatch email';
      }
    } catch (e) {
      emailDeliveryStatus = 'FAILED';
      emailDeliveryError = e.message;
    }

    // 4. Save verification record with SHA-256 hash
    await OtpVerification.create({
      userId: user._id,
      email: user.email,
      phone: user.phone,
      userName: user.name,
      otpHash,
      purpose: 'LOGIN_2FA',
      challengeId,
      expiresAt,
      resendAvailableAt,
      attempts: 0,
      maxAttempts: 5,
      emailDeliveryStatus,
      emailDeliveryError,
      rememberDeviceRequested: Boolean(rememberDevice),
      status: 'PENDING',
    });

    await ActivityLog.create({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'CUSTOMER_LOGIN_2FA_DISPATCHED',
      category: 'AUTH',
      details: { email: user.email, challengeId, emailDeliveryStatus },
      ipAddress: req.ip || '127.0.0.1',
    });

    // 5. Return challenge identifier
    return res.status(200).json({
      success: true,
      requires2FA: true,
      purpose: 'LOGIN_2FA',
      message: 'Two-factor verification code dispatched to your registered email address.',
      data: {
        challengeId,
        maskedEmail: maskEmail(user.email),
        maskedPhone: maskPhone(user.phone),
        emailDeliveryStatus,
        emailDeliveryError: emailDeliveryError || null,
        resendCooldownSeconds: 60,
        expiresInSeconds: 300,
      },
    });
  } catch (err) {
    console.error('Login Error:', err);
    res.status(500).json({
      success: false,
      message: 'Server error during login. Please try again.',
      error: err.message,
    });
  }
};

// Customer Online: Verify Two-Factor Authentication OTP and Complete Login
export const verifyCustomerLogin2FA = async (req, res) => {
  try {
    const { challengeId, otp } = req.body;
    if (!challengeId || !challengeId.trim()) {
      return res.status(400).json({ success: false, message: 'Challenge identifier is required.' });
    }
    if (!otp || !otp.trim()) {
      return res.status(400).json({ success: false, message: '6-digit verification code is required.' });
    }

    const cleanOtp = otp.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      return res.status(400).json({ success: false, message: 'Verification code must be exactly 6 digits.' });
    }

    const record = await OtpVerification.findOne({
      challengeId: challengeId.trim(),
      purpose: 'LOGIN_2FA',
      used: false,
    }).select('+otpHash');

    if (!record) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or already used verification challenge. Please sign in again.',
      });
    }

    // 1. Enforce 5-minute expiry
    if (new Date() > new Date(record.expiresAt)) {
      record.used = true;
      await record.save();
      return res.status(400).json({
        success: false,
        message: 'Verification code has expired (5-minute limit). Please sign in again or request a new code.',
      });
    }

    // 2. Enforce maximum 5 attempts
    if (record.attempts >= record.maxAttempts) {
      record.used = true;
      await record.save();
      return res.status(429).json({
        success: false,
        message: 'Maximum verification attempts exceeded (5/5). For your security, this verification session is terminated.',
      });
    }

    // 3. Constant-time hash verification
    const isValid = record.verifyOtp(cleanOtp);
    if (!isValid) {
      record.attempts += 1;
      if (record.attempts >= record.maxAttempts) {
        record.used = true;
        await record.save();
        return res.status(429).json({
          success: false,
          message: 'Maximum verification attempts exceeded (5/5). For your security, this verification session is terminated.',
        });
      }
      await record.save();
      const remaining = record.maxAttempts - record.attempts;
      return res.status(400).json({
        success: false,
        message: `Invalid verification code. ${remaining} attempt(s) remaining.`,
      });
    }

    // 4. Invalidate challenge on success (single-use)
    record.verified = true;
    record.used = true;
    record.status = 'CONSUMED';
    record.authMethod = 'email_otp';
    await record.save();

    const user = await User.findById(record.userId);
    if (!user || !user.isActive) {
      return res.status(403).json({
        success: false,
        message: 'Account is inactive or no longer exists.',
      });
    }

    user.lastLogin = new Date();
    await user.save();

    await ActivityLog.create({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'CUSTOMER_LOGIN_2FA_SUCCESS',
      category: 'AUTH',
      details: { email: user.email, challengeId: record.challengeId },
      ipAddress: req.ip || '127.0.0.1',
    });

    await OtpAuditLog.create({
      challengeId: record.challengeId,
      userId: user._id,
      userName: user.name,
      email: user.email,
      phone: user.phone,
      purpose: 'LOGIN_2FA',
      emailDeliveryStatus: record.emailDeliveryStatus,
      emailDeliveryError: record.emailDeliveryError,
      resolution: 'EMAIL_OTP_VERIFIED',
      decisionTimestamp: new Date(),
      note: 'Verified directly via email OTP code',
      ipAddress: req.ip || '127.0.0.1',
    });

    // 5. Issue trusted-device cookie if requested during login (Customers only)
    let trustedDeviceSaved = false;
    const shouldTrustDevice =
      user.role === ROLES.CUSTOMER &&
      user.isActive &&
      user.accountStatus === 'ACTIVE' &&
      (record.rememberDeviceRequested ||
        req.body.rememberDevice === true ||
        req.body.rememberDevice === 'true');

    if (shouldTrustDevice) {
      const trustedDevice = await issueTrustedDevice(req, res, user);
      if (trustedDevice) {
        trustedDeviceSaved = true;
        await ActivityLog.create({
          userId: user._id,
          userName: user.name,
          userRole: user.role,
          action: 'TRUSTED_DEVICE_REGISTERED',
          category: 'AUTH',
          details: {
            email: user.email,
            deviceId: trustedDevice._id,
            deviceName: trustedDevice.deviceName,
          },
          ipAddress: req.ip || '127.0.0.1',
        });
      }
    }

    // 6. Create persistent sliding session + issue JWT token
    const { token, session } = await createAuthSession(req, res, user);

    return res.status(200).json({
      success: true,
      message: `Two-factor verification successful. Welcome back, ${user.name}!`,
      data: {
        token,
        user: user.toSafeObject(),
        trustedDeviceSaved,
        session,
      },
    });
  } catch (err) {
    console.error('[verifyCustomerLogin2FA Error]', err);
    return res.status(500).json({ success: false, message: 'Server error during 2FA verification.' });
  }
};

// Customer Online: Resend Two-Factor Authentication OTP
export const resendCustomerLogin2FA = async (req, res) => {
  try {
    const { challengeId } = req.body;
    if (!challengeId || !challengeId.trim()) {
      return res.status(400).json({ success: false, message: 'Challenge identifier is required.' });
    }

    const record = await OtpVerification.findOne({
      challengeId: challengeId.trim(),
      purpose: 'LOGIN_2FA',
      used: false,
    });

    if (!record) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired login challenge. Please sign in again.',
      });
    }

    const now = new Date();
    if (now < new Date(record.resendAvailableAt)) {
      const waitSeconds = Math.ceil((new Date(record.resendAvailableAt).getTime() - now.getTime()) / 1000);
      return res.status(429).json({
        success: false,
        message: `Please wait ${waitSeconds} second(s) before requesting a new verification code.`,
        data: { remainingSeconds: waitSeconds },
      });
    }

    // Invalidate old challenge
    record.used = true;
    await record.save();

    const user = await User.findById(record.userId);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    // Create fresh challenge & OTP
    const newOtpCode = OtpVerification.generateNumericOtp();
    const newChallengeId = crypto.randomBytes(32).toString('hex');
    const newOtpHash = OtpVerification.hashOtp(newOtpCode);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
    const resendAvailableAt = new Date(Date.now() + 60 * 1000);

    let emailDeliveryStatus = 'PENDING';
    let emailDeliveryError = '';
    try {
      const emailResult = await sendOtpEmail({
        email: user.email,
        name: user.name,
        otp: newOtpCode,
        purpose: 'LOGIN_2FA',
        expiresMinutes: 5,
      });

      if (emailResult.success) {
        emailDeliveryStatus = 'ACCEPTED';
      } else if (emailResult.notConfigured) {
        emailDeliveryStatus = 'NOT_CONFIGURED';
        emailDeliveryError = emailResult.message || 'Email service not configured';
      } else {
        emailDeliveryStatus = 'FAILED';
        emailDeliveryError = emailResult.error || emailResult.reason || 'Failed to dispatch email';
      }
    } catch (e) {
      emailDeliveryStatus = 'FAILED';
      emailDeliveryError = e.message;
    }

    await OtpVerification.create({
      userId: user._id,
      email: user.email,
      phone: user.phone,
      userName: user.name,
      otpHash: newOtpHash,
      purpose: 'LOGIN_2FA',
      challengeId: newChallengeId,
      expiresAt,
      resendAvailableAt,
      attempts: 0,
      maxAttempts: 5,
      emailDeliveryStatus,
      emailDeliveryError,
      rememberDeviceRequested: Boolean(record.rememberDeviceRequested),
      status: 'PENDING',
    });

    return res.status(200).json({
      success: true,
      message: 'A fresh verification code has been dispatched to your email address.',
      data: {
        challengeId: newChallengeId,
        maskedEmail: maskEmail(user.email),
        emailDeliveryStatus,
        emailDeliveryError: emailDeliveryError || null,
        resendCooldownSeconds: 60,
        expiresInSeconds: 300,
      },
    });
  } catch (err) {
    console.error('[resendCustomerLogin2FA Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to resend verification code.' });
  }
};

// Customer: Verify Registration OTP
export const verifyRegistrationOtp = async (req, res) => {
  try {
    const { challengeId, otp } = req.body;
    if (!challengeId || !challengeId.trim()) {
      return res.status(400).json({ success: false, message: 'Challenge identifier is required.' });
    }
    if (!otp || !otp.trim()) {
      return res.status(400).json({ success: false, message: '6-digit verification code is required.' });
    }

    const cleanOtp = otp.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      return res.status(400).json({ success: false, message: 'Verification code must be exactly 6 digits.' });
    }

    const record = await OtpVerification.findOne({
      challengeId: challengeId.trim(),
      purpose: 'REGISTRATION',
      used: false,
    }).select('+otpHash');

    if (!record) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or already used registration challenge. Please register again.',
      });
    }

    if (new Date() > new Date(record.expiresAt)) {
      record.used = true;
      record.status = 'EXPIRED';
      await record.save();
      return res.status(400).json({
        success: false,
        message: 'Verification code has expired (5-minute limit). Please request a new code or request Admin Assistance.',
      });
    }

    if (record.attempts >= record.maxAttempts) {
      record.used = true;
      await record.save();
      return res.status(429).json({
        success: false,
        message: 'Maximum verification attempts exceeded (5/5). For your security, this verification session is terminated.',
      });
    }

    const isValid = record.verifyOtp(cleanOtp);
    if (!isValid) {
      record.attempts += 1;
      if (record.attempts >= record.maxAttempts) {
        record.used = true;
        await record.save();
        return res.status(429).json({
          success: false,
          message: 'Maximum verification attempts exceeded (5/5). For your security, this verification session is terminated.',
        });
      }
      await record.save();
      const remaining = record.maxAttempts - record.attempts;
      return res.status(400).json({
        success: false,
        message: `Invalid verification code. ${remaining} attempt(s) remaining.`,
      });
    }

    record.verified = true;
    record.used = true;
    record.status = 'CONSUMED';
    record.authMethod = 'email_otp';
    await record.save();

    const user = await User.findById(record.userId).select('+dateOfBirth');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User account not found.' });
    }

    const minorAge = user.dateOfBirth ? calculateAgeFromDob(user.dateOfBirth) : null;
    if (
      user.accountStatus === 'PENDING_PARENTAL_CONSENT' ||
      user.ageVerification?.status === 'MINOR_PENDING_CONSENT' ||
      (minorAge !== null && minorAge < 18 && user.ageVerification?.status !== 'MINOR_CONSENT_VERIFIED')
    ) {
      return res.status(403).json({
        success: false,
        requiresParentalConsent: true,
        message: 'Account requires verified parental/legal guardian consent before activation.',
      });
    }

    user.accountStatus = 'ACTIVE';
    user.isEmailVerified = true;
    user.emailVerificationMethod = 'email_otp';
    user.isActive = true;
    user.lastLogin = new Date();
    await user.save();

    await ActivityLog.create({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'USER_REGISTER_VERIFIED',
      category: 'AUTH',
      details: { email: user.email, phone: user.phone, challengeId: record.challengeId },
      ipAddress: req.ip || '127.0.0.1',
    });

    await OtpAuditLog.create({
      challengeId: record.challengeId,
      userId: user._id,
      userName: user.name,
      email: user.email,
      phone: user.phone,
      purpose: 'REGISTRATION',
      emailDeliveryStatus: record.emailDeliveryStatus,
      emailDeliveryError: record.emailDeliveryError,
      resolution: 'EMAIL_OTP_VERIFIED',
      decisionTimestamp: new Date(),
      note: 'Customer verified registration via direct email OTP code',
      ipAddress: req.ip || '127.0.0.1',
    });

    if (user.email) {
      sendWelcomeEmail({ user }).catch((err) =>
        console.error('[Registration Welcome Email Error]:', err.message)
      );
    }

    const { token, session } = await createAuthSession(req, res, user);

    return res.status(200).json({
      success: true,
      message: 'Registration verified successfully! Welcome to NOAH GAMING.',
      data: {
        token,
        user: user.toSafeObject(),
        session,
      },
    });
  } catch (err) {
    console.error('[verifyRegistrationOtp Error]', err);
    return res.status(500).json({ success: false, message: 'Server error during registration verification.' });
  }
};

// Customer: Resend Registration OTP
export const resendRegistrationOtp = async (req, res) => {
  try {
    const { challengeId } = req.body;
    if (!challengeId || !challengeId.trim()) {
      return res.status(400).json({ success: false, message: 'Challenge identifier is required.' });
    }

    const record = await OtpVerification.findOne({
      challengeId: challengeId.trim(),
      purpose: 'REGISTRATION',
      used: false,
    });

    if (!record) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired registration challenge. Please register again.',
      });
    }

    const now = new Date();
    if (now < new Date(record.resendAvailableAt)) {
      const waitSeconds = Math.ceil((new Date(record.resendAvailableAt).getTime() - now.getTime()) / 1000);
      return res.status(429).json({
        success: false,
        message: `Please wait ${waitSeconds} second(s) before requesting a new verification code.`,
        data: { remainingSeconds: waitSeconds },
      });
    }

    record.used = true;
    await record.save();

    const user = await User.findById(record.userId);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const newOtpCode = OtpVerification.generateNumericOtp();
    const newChallengeId = crypto.randomBytes(32).toString('hex');
    const newOtpHash = OtpVerification.hashOtp(newOtpCode);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
    const resendAvailableAt = new Date(Date.now() + 60 * 1000);

    let emailDeliveryStatus = 'PENDING';
    let emailDeliveryError = '';
    try {
      const emailResult = await sendOtpEmail({
        email: user.email,
        name: user.name,
        otp: newOtpCode,
        purpose: 'REGISTRATION',
        expiresMinutes: 5,
      });

      if (emailResult.success) {
        emailDeliveryStatus = 'ACCEPTED';
      } else if (emailResult.notConfigured) {
        emailDeliveryStatus = 'NOT_CONFIGURED';
        emailDeliveryError = emailResult.message || 'Email service not configured';
      } else {
        emailDeliveryStatus = 'FAILED';
        emailDeliveryError = emailResult.error || emailResult.reason || 'Failed to dispatch email';
      }
    } catch (e) {
      emailDeliveryStatus = 'FAILED';
      emailDeliveryError = e.message;
    }

    await OtpVerification.create({
      userId: user._id,
      email: user.email,
      phone: user.phone,
      userName: user.name,
      otpHash: newOtpHash,
      purpose: 'REGISTRATION',
      challengeId: newChallengeId,
      expiresAt,
      resendAvailableAt,
      attempts: 0,
      maxAttempts: 5,
      emailDeliveryStatus,
      emailDeliveryError,
      status: 'PENDING',
    });

    return res.status(200).json({
      success: true,
      message: 'A fresh verification code has been dispatched to your email address.',
      data: {
        challengeId: newChallengeId,
        maskedEmail: maskEmail(user.email),
        emailDeliveryStatus,
        emailDeliveryError: emailDeliveryError || null,
        resendCooldownSeconds: 60,
        expiresInSeconds: 300,
      },
    });
  } catch (err) {
    console.error('[resendRegistrationOtp Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to resend registration code.' });
  }
};

// Customer: Request Admin Assistance for Pending OTP
export const requestOtpAssistance = async (req, res) => {
  try {
    const { challengeId } = req.body;
    if (!challengeId || !challengeId.trim()) {
      return res.status(400).json({ success: false, message: 'Challenge identifier is required.' });
    }

    const record = await OtpVerification.findOne({
      challengeId: challengeId.trim(),
      used: false,
    });

    if (!record) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired verification challenge. Please initiate authentication again.',
      });
    }

    if (new Date() > new Date(record.expiresAt)) {
      record.status = 'EXPIRED';
      record.used = true;
      await record.save();
      return res.status(400).json({
        success: false,
        message: 'Verification challenge has expired (5-minute limit). Please initiate authentication again.',
      });
    }

    record.assistanceRequested = true;
    record.assistanceRequestedAt = new Date();
    record.status = 'AWAITING_ADMIN_ASSISTANCE';
    await record.save();

    // Dedicated Admin Assistance record: strictly isolated from OTP Manager entries
    await AdminAssistanceRequest.findOneAndUpdate(
      { challengeId: record.challengeId },
      {
        userId: record.userId,
        userName: record.userName || 'Customer',
        email: record.email,
        phone: record.phone || '',
        challengeId: record.challengeId,
        requestType: record.purpose === 'LOGIN_2FA' ? 'LOGIN_2FA' : (record.purpose === 'GUEST_CONVERSION' ? 'GUEST_CONVERSION' : 'REGISTRATION'),
        status: 'PENDING',
        emailDeliveryStatus: record.emailDeliveryStatus || 'PENDING',
        emailDeliveryError: record.emailDeliveryError || '',
        expiresAt: record.expiresAt,
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    await ActivityLog.create({
      userId: record.userId,
      userName: record.userName || 'Customer',
      userRole: ROLES.CUSTOMER,
      action: 'OTP_ADMIN_ASSISTANCE_REQUESTED',
      category: 'AUTH',
      details: { email: record.email, phone: record.phone, challengeId: record.challengeId, purpose: record.purpose },
      ipAddress: req.ip || '127.0.0.1',
    });

    const expiresInSeconds = Math.max(0, Math.floor((new Date(record.expiresAt).getTime() - Date.now()) / 1000));

    return res.status(200).json({
      success: true,
      message: 'Admin assistance requested. Lounge administration has been alerted to review and verify your request.',
      data: {
        challengeId: record.challengeId,
        status: record.status,
        expiresInSeconds,
      },
    });
  } catch (err) {
    console.error('[requestOtpAssistance Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to request admin assistance.' });
  }
};

// Customer: Check OTP Assistance Status (Polled by client)
export const getOtpAssistanceStatus = async (req, res) => {
  try {
    const { challengeId } = req.params;
    if (!challengeId || !challengeId.trim()) {
      return res.status(400).json({ success: false, message: 'Challenge identifier is required.' });
    }

    const record = await OtpVerification.findOne({ challengeId: challengeId.trim() });
    if (!record) {
      return res.status(404).json({ success: false, message: 'Verification challenge not found.' });
    }

    if (record.status === 'CONSUMED') {
      return res.status(200).json({
        success: true,
        data: {
          status: 'CONSUMED',
          purpose: record.purpose,
        },
      });
    }

    const isExpired = new Date() > new Date(record.expiresAt);
    if (isExpired && record.status !== 'APPROVED' && record.status !== 'REJECTED') {
      if (!record.used) {
        record.used = true;
        record.status = 'EXPIRED';
        await record.save();
      }
      return res.status(200).json({
        success: true,
        data: {
          status: 'EXPIRED',
          purpose: record.purpose,
          message: 'Challenge validity has expired (5-minute limit).',
          expiresInSeconds: 0,
        },
      });
    }

    const expiresInSeconds = Math.max(0, Math.floor((new Date(record.expiresAt).getTime() - Date.now()) / 1000));

    return res.status(200).json({
      success: true,
      data: {
        status: record.status, // 'PENDING', 'AWAITING_ADMIN_ASSISTANCE', 'APPROVED', 'REJECTED', 'EXPIRED'
        purpose: record.purpose,
        emailDeliveryStatus: record.emailDeliveryStatus,
        assistanceRequested: record.assistanceRequested,
        approvalToken: record.status === 'APPROVED' ? record.approvalToken : null,
        rejectionReason: record.status === 'REJECTED' ? record.adminDecision?.reason : null,
        expiresInSeconds,
      },
    });
  } catch (err) {
    console.error('[getOtpAssistanceStatus Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve challenge status.' });
  }
};

// Customer: Complete Authentication via Admin Approval
export const completeOtpAssistance = async (req, res) => {
  try {
    const { challengeId, approvalToken } = req.body;
    if (!challengeId || !challengeId.trim()) {
      return res.status(400).json({ success: false, message: 'Challenge identifier is required.' });
    }
    if (!approvalToken || !approvalToken.trim()) {
      return res.status(400).json({ success: false, message: 'Approval token is required.' });
    }

    const record = await OtpVerification.findOne({
      challengeId: challengeId.trim(),
      approvalToken: approvalToken.trim(),
      status: 'APPROVED',
      used: false,
    });

    if (!record) {
      return res.status(400).json({
        success: false,
        message: 'Invalid, expired, or already consumed approval token.',
      });
    }

    if (new Date() > new Date(record.expiresAt)) {
      record.used = true;
      record.status = 'EXPIRED';
      await record.save();
      return res.status(400).json({
        success: false,
        message: 'This approval session has expired (5-minute limit). Please sign in or register again.',
      });
    }

    // Invalidate immediately (single-use guarantee)
    record.used = true;
    record.verified = true;
    record.status = 'CONSUMED';
    record.authMethod = 'admin_assisted';
    await record.save();

    await AdminAssistanceRequest.updateOne(
      { challengeId: record.challengeId },
      { status: 'CONSUMED' }
    ).catch(() => {});

    const user = await User.findById(record.userId).select('+dateOfBirth');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User account not found.' });
    }

    const minorAge = user.dateOfBirth ? calculateAgeFromDob(user.dateOfBirth) : null;
    if (
      user.accountStatus === 'PENDING_PARENTAL_CONSENT' ||
      user.ageVerification?.status === 'MINOR_PENDING_CONSENT' ||
      (minorAge !== null && minorAge < 18 && user.ageVerification?.status !== 'MINOR_CONSENT_VERIFIED')
    ) {
      return res.status(403).json({
        success: false,
        requiresParentalConsent: true,
        message: 'Account requires verified parental/legal guardian consent before activation.',
      });
    }

    if (record.purpose === 'REGISTRATION') {
      user.accountStatus = 'ACTIVE';
      user.isEmailVerified = true;
      user.emailVerificationMethod = 'admin_assisted';
      user.isActive = true;
      if (user.email) {
        sendWelcomeEmail({ user }).catch((err) =>
          console.error('[Welcome Email Error]:', err.message)
        );
      }
    } else if (record.purpose === 'GUEST_CONVERSION') {
      user.accountType = 'REGISTERED';
      user.isGuest = false;
      user.accountStatus = 'ACTIVE';
      user.isEmailVerified = true;
      user.emailVerificationMethod = 'admin_assisted';
      user.guestConvertedAt = new Date();
      user.isActive = true;
      if (req.body.password && String(req.body.password).trim().length >= 6) {
        user.password = String(req.body.password).trim();
      }
      if (user.email) {
        sendWelcomeEmail({ user }).catch((err) =>
          console.error('[Conversion Welcome Email Error]:', err.message)
        );
      }
    }

    user.lastLogin = new Date();
    await user.save();

    await ActivityLog.create({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'OTP_ADMIN_ASSISTANCE_COMPLETED',
      category: 'AUTH',
      details: {
        email: user.email,
        phone: user.phone,
        challengeId: record.challengeId,
        purpose: record.purpose,
        approvedBy: record.adminDecision?.adminName,
      },
      ipAddress: req.ip || '127.0.0.1',
    });

    await OtpAuditLog.create({
      challengeId: record.challengeId,
      userId: user._id,
      userName: user.name,
      email: user.email,
      phone: user.phone,
      purpose: record.purpose,
      emailDeliveryStatus: record.emailDeliveryStatus,
      emailDeliveryError: record.emailDeliveryError,
      assistanceRequested: true,
      assistanceRequestedAt: record.assistanceRequestedAt,
      resolution: 'ADMIN_APPROVED',
      adminId: record.adminDecision?.adminId,
      adminName: record.adminDecision?.adminName,
      decisionTimestamp: record.adminDecision?.decidedAt || new Date(),
      note: record.adminDecision?.reason || 'Verified via Admin-Assisted OTP Fallback',
      ipAddress: req.ip || '127.0.0.1',
    });

    let trustedDeviceSaved = false;
    if (
      record.purpose === 'LOGIN_2FA' &&
      user.role === ROLES.CUSTOMER &&
      user.isActive &&
      user.accountStatus === 'ACTIVE' &&
      record.rememberDeviceRequested
    ) {
      const trustedDevice = await issueTrustedDevice(req, res, user);
      if (trustedDevice) trustedDeviceSaved = true;
    }

    const { token, session } = await createAuthSession(req, res, user);

    return res.status(200).json({
      success: true,
      message: 'Authentication verified successfully by Administrator. Welcome to NOAH GAMING!',
      data: {
        token,
        user: user.toSafeObject(),
        trustedDeviceSaved,
        session,
      },
    });
  } catch (err) {
    console.error('[completeOtpAssistance Error]', err);
    return res.status(500).json({ success: false, message: 'Server error during assistance completion.' });
  }
};

// Get Current User Profile
export const getMe = async (req, res) => {
  try {
    res.status(200).json({
      success: true,
      data: {
        user: req.user,
      },
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch user profile',
      error: err.message,
    });
  }
};

// Update Profile
export const updateProfile = async (req, res) => {
  try {
    const { name, phone } = req.body;
    const user = req.user;

    if (name) user.name = name.trim();
    if (phone) {
      // Check phone uniqueness
      const existing = await User.findOne({ phone: phone.trim(), _id: { $ne: user._id } });
      if (existing) {
        return res.status(409).json({
          success: false,
          message: 'This mobile number is already in use by another account.',
        });
      }
      user.phone = phone.trim();
    }

    await user.save();

    await ActivityLog.create({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'UPDATE_PROFILE',
      category: 'AUTH',
      details: { name: user.name, phone: user.phone },
      ipAddress: req.ip || '127.0.0.1',
    });

    res.status(200).json({
      success: true,
      message: 'Profile updated successfully.',
      data: {
        user: user.toSafeObject(),
      },
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: 'Error updating profile',
      error: err.message,
    });
  }
};

// Customer Online: Request OTP to convert guest profile
// Supports { name, phone, email } (strictly matching by verified contact only, never by name) as well as legacy { identifier, email }
export const requestConversionOtpOnline = async (req, res) => {
  try {
    const { identifier, name, phone, email } = req.body;

    let user = null;
    let suppliedEmail = null;

    if (identifier && String(identifier).trim()) {
      const clean = String(identifier).trim();
      const isEmail = clean.includes('@');

      if (isEmail) {
        const cleanEmail = normalizeEmail(clean);
        if (!isValidEmail(cleanEmail)) {
          return res.status(400).json({
            success: false,
            message: 'Please enter a valid email address (e.g. player@example.com).',
          });
        }
        user = await User.findOne({ email: cleanEmail });
      } else {
        const cleanPhone = normalizePhone(clean);
        if (!isValidIndianPhone(cleanPhone)) {
          return res.status(400).json({
            success: false,
            message: 'Please enter a valid 10-digit mobile number or valid email address.',
          });
        }
        user = await User.findOne({
          $or: [
            { phone: cleanPhone },
            { phone: `+91${cleanPhone}` },
            { phone: `+91 ${cleanPhone}` },
          ],
        });
      }
    } else {
      if (!name || !String(name).trim() || String(name).trim().length < 2) {
        return res.status(400).json({
          success: false,
          message: 'Full name is required (at least 2 characters).',
        });
      }

      const hasPhone = phone !== undefined && phone !== null && String(phone).trim() !== '';
      const hasEmail = email !== undefined && email !== null && String(email).trim() !== '';

      if (!hasPhone && !hasEmail) {
        return res.status(400).json({
          success: false,
          code: 'CONTACT_REQUIRED_FOR_CLAIM',
          message: 'A mobile number or email address is required to locate existing walk-in bookings. You can create a new profile instead.',
        });
      }

      let userByPhone = null;
      let userByEmail = null;

      if (hasPhone) {
        const cleanPhone = normalizePhone(String(phone));
        if (!isValidIndianPhone(cleanPhone)) {
          return res.status(400).json({
            success: false,
            message: 'Mobile number must be a valid 10-digit number.',
          });
        }
        userByPhone = await User.findOne({
          $or: [
            { phone: cleanPhone },
            { phone: `+91${cleanPhone}` },
            { phone: `+91 ${cleanPhone}` },
          ],
        });
      }

      if (hasEmail) {
        const cleanEmail = normalizeEmail(String(email));
        if (!isValidEmail(cleanEmail) || isPlaceholderEmail(cleanEmail)) {
          return res.status(400).json({
            success: false,
            message: 'Please enter a valid email address (e.g. player@example.com).',
          });
        }
        suppliedEmail = cleanEmail;
        userByEmail = await User.findOne({ email: cleanEmail });
      }

      if (userByPhone && userByEmail && userByPhone._id.toString() !== userByEmail._id.toString()) {
        return res.status(409).json({
          success: false,
          message: 'The entered mobile number and email address belong to two different profiles. Please check your details.',
        });
      }

      user = userByPhone || userByEmail;
    }

    if (!user) {
      return res.status(404).json({
        success: false,
        code: 'PROFILE_NOT_FOUND',
        message: 'No existing gaming profile found matching that mobile number or email address. You can check your details or create a new profile instead.',
      });
    }

    if (user.accountType === 'REGISTERED' && !user.isGuest) {
      return res.status(400).json({
        success: false,
        message: 'This account is already registered! Please sign in directly or use Forgot Password to reset your password.',
      });
    }

    // Determine target email: must be real and valid
    let targetEmail = user.email ? normalizeEmail(user.email) : '';
    if (!isValidEmail(targetEmail) || isPlaceholderEmail(targetEmail)) {
      const candidateEmail = suppliedEmail || (email && String(email).trim() ? normalizeEmail(String(email)) : '');
      if (candidateEmail && isValidEmail(candidateEmail) && !isPlaceholderEmail(candidateEmail)) {
        const emailOwner = await User.findOne({ email: candidateEmail, _id: { $ne: user._id } });
        if (emailOwner) {
          return res.status(409).json({
            success: false,
            message: `Email '${candidateEmail}' is already registered to another account.`,
          });
        }
        targetEmail = candidateEmail;
        user.email = targetEmail;
        await user.save();
      } else {
        return res.status(400).json({
          success: false,
          requiresEmailInput: true,
          message: 'Your walk-in profile does not have an email on file. Please enter your valid email address to receive your verification code.',
        });
      }
    }

    // Check resend cooldown (60 seconds)
    const recentOtp = await OtpVerification.findOne({
      userId: user._id,
      purpose: 'GUEST_CONVERSION',
      used: false,
    }).sort({ createdAt: -1 });

    if (recentOtp && new Date() < new Date(recentOtp.resendAvailableAt)) {
      const remainingSeconds = Math.ceil((new Date(recentOtp.resendAvailableAt).getTime() - Date.now()) / 1000);
      return res.status(429).json({
        success: false,
        message: `Please wait ${remainingSeconds} second(s) before requesting a new verification code.`,
        data: { remainingSeconds },
      });
    }

    // Invalidate prior conversion OTPs
    await OtpVerification.updateMany(
      { userId: user._id, purpose: 'GUEST_CONVERSION', used: false },
      { used: true }
    );

    // Generate secure 6-digit OTP and store SHA-256 hash
    const challengeId = crypto.randomBytes(32).toString('hex');
    const otpCode = OtpVerification.generateNumericOtp();
    const otpHash = OtpVerification.hashOtp(otpCode);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes
    const resendAvailableAt = new Date(Date.now() + 60 * 1000); // 60s cooldown

    // Dispatch real email via Resend
    let emailDeliveryStatus = 'PENDING';
    let emailDeliveryError = '';
    try {
      const emailResult = await sendOtpEmail({
        email: targetEmail,
        name: user.name,
        otp: otpCode,
        purpose: 'GUEST_CONVERSION',
        expiresMinutes: 5,
      });

      if (emailResult.success) {
        emailDeliveryStatus = 'ACCEPTED';
      } else if (emailResult.notConfigured) {
        emailDeliveryStatus = 'NOT_CONFIGURED';
        emailDeliveryError = emailResult.message || 'Email service not configured on server';
      } else {
        emailDeliveryStatus = 'FAILED';
        emailDeliveryError = emailResult.error || emailResult.reason || 'Failed to dispatch email';
      }
    } catch (e) {
      emailDeliveryStatus = 'FAILED';
      emailDeliveryError = e.message;
    }

    await OtpVerification.create({
      userId: user._id,
      email: targetEmail,
      phone: user.phone,
      userName: user.name,
      otpHash,
      purpose: 'GUEST_CONVERSION',
      challengeId,
      expiresAt,
      resendAvailableAt,
      attempts: 0,
      maxAttempts: 5,
      emailDeliveryStatus,
      emailDeliveryError,
      status: 'PENDING',
    });

    await ActivityLog.create({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'GUEST_CONVERSION_OTP_SENT',
      category: 'AUTH',
      details: { email: targetEmail, phone: user.phone, challengeId, emailDeliveryStatus },
      ipAddress: req.ip || '127.0.0.1',
    });

    res.status(200).json({
      success: true,
      message: emailDeliveryStatus === 'ACCEPTED'
        ? `Verification code sent to ${maskEmail(targetEmail)}.`
        : 'Verification challenge created, but email delivery is restricted. If you do not receive the email, you can request Admin Assistance.',
      data: {
        challengeId,
        userId: user._id,
        phone: user.phone,
        email: targetEmail,
        name: user.name,
        maskedPhone: user.phone ? maskPhone(user.phone) : null,
        maskedEmail: maskEmail(targetEmail),
        emailDeliveryStatus,
        emailDeliveryError: emailDeliveryError || null,
        resendCooldownSeconds: 60,
        expiresInSeconds: 300,
      },
    });
  } catch (err) {
    console.error('[requestConversionOtpOnline Error]', err);
    res.status(500).json({ success: false, message: 'Failed to request conversion OTP', error: err.message });
  }
};

// Customer Online: Verify OTP and complete guest conversion to registered account
export const verifyConversionOtpOnline = async (req, res) => {
  try {
    const { challengeId, userId, phone, otp, password, name, email } = req.body;

    let user = null;
    let record = null;

    if (challengeId && challengeId.trim()) {
      record = await OtpVerification.findOne({
        challengeId: challengeId.trim(),
        purpose: 'GUEST_CONVERSION',
        used: false,
      }).select('+otpHash');
      if (record) {
        user = await User.findById(record.userId).select('+password');
      }
    }

    if (!user) {
      const query = {};
      if (userId) query._id = userId;
      else if (phone) {
        const cleanPhone = normalizePhone(phone);
        query.$or = [{ phone: cleanPhone }, { phone: `+91${cleanPhone}` }];
      } else {
        return res.status(400).json({ success: false, message: 'Challenge identifier, User ID, or mobile number is required.' });
      }

      user = await User.findOne(query).select('+password');
    }

    if (!user) {
      return res.status(404).json({ success: false, message: 'Guest account not found.' });
    }

    if (user.accountType === 'REGISTERED' && !user.isGuest) {
      return res.status(400).json({
        success: false,
        message: 'This account is already registered. Please sign in.',
      });
    }

    if (!otp || !otp.trim()) {
      return res.status(400).json({ success: false, message: 'Verification OTP is required.' });
    }

    const cleanOtp = otp.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      return res.status(400).json({ success: false, message: 'Verification code must be exactly 6 digits.' });
    }

    if (!record) {
      record = await OtpVerification.findOne({
        userId: user._id,
        purpose: 'GUEST_CONVERSION',
        used: false,
      }).select('+otpHash').sort({ createdAt: -1 });
    }

    if (!record) {
      return res.status(400).json({
        success: false,
        message: 'No active verification code found. Please request a new code.',
      });
    }

    // 1. Enforce 5-minute expiry
    if (new Date() > new Date(record.expiresAt)) {
      record.used = true;
      record.status = 'EXPIRED';
      await record.save();
      return res.status(400).json({
        success: false,
        message: 'Verification code has expired (5-minute limit). Please request a new code.',
      });
    }

    // 2. Enforce maximum 5 attempts
    if (record.attempts >= record.maxAttempts) {
      record.used = true;
      record.status = 'EXPIRED';
      await record.save();
      return res.status(429).json({
        success: false,
        message: 'Maximum verification attempts exceeded (5/5). Please request a new code.',
      });
    }

    // 3. Constant-time hash check
    const isValid = record.verifyOtp(cleanOtp);
    if (!isValid) {
      record.attempts += 1;
      if (record.attempts >= record.maxAttempts) {
        record.used = true;
        record.status = 'EXPIRED';
        await record.save();
        return res.status(429).json({
          success: false,
          message: 'Maximum verification attempts exceeded (5/5). Please request a new code.',
        });
      }
      await record.save();
      const remaining = record.maxAttempts - record.attempts;
      return res.status(400).json({
        success: false,
        message: `Invalid verification code. ${remaining} attempt(s) remaining.`,
      });
    }

    // 4. Invalidate OTP immediately upon success (single-use)
    record.verified = true;
    record.used = true;
    record.status = 'CONSUMED';
    await record.save();

    if (!password || password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters long.' });
    }

    if (email && email.trim()) {
      const cleanEmail = normalizeEmail(email);
      if (cleanEmail !== user.email) {
        const emailExists = await User.findOne({ email: cleanEmail, _id: { $ne: user._id } });
        if (emailExists) {
          return res.status(409).json({ success: false, message: `Email '${cleanEmail}' is already registered.` });
        }
        user.email = cleanEmail;
      }
    } else if (record.email && (!user.email || isPlaceholderEmail(user.email))) {
      user.email = record.email;
    }

    if (name && name.trim()) user.name = name.trim();

    user.accountType = 'REGISTERED';
    user.isGuest = false;
    user.accountStatus = 'ACTIVE';
    user.isEmailVerified = true;
    user.emailVerificationMethod = 'email_otp';
    user.guestConvertedAt = new Date();
    user.guestConvertedBy = user._id;
    user.password = password;

    await user.save();

    await ActivityLog.create({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'GUEST_SELF_CONVERSION_SUCCESS',
      category: 'AUTH',
      customerId: user._id,
      description: `Customer self-converted guest account '${user.name}' (${user.phone}) to registered account online`,
      details: { userId: user._id, phone: user.phone, email: user.email },
      ipAddress: req.ip || '127.0.0.1',
    });

    // Send Welcome Email for converted customer
    if (user.email) {
      sendWelcomeEmail({ user }).catch((err) =>
        console.error('[Conversion Welcome Email Error]:', err.message)
      );
    }

    const { token, session } = await createAuthSession(req, res, user);

    res.status(200).json({
      success: true,
      message: 'Account successfully registered and connected to all past gaming history!',
      data: {
        token,
        user: user.toSafeObject(),
        session,
      },
    });
  } catch (err) {
    console.error('[verifyConversionOtpOnline Error]', err);
    res.status(500).json({ success: false, message: 'Failed to convert account', error: err.message });
  }
};

// Customer Online: Create a brand-new standalone profile from Claim Your Profile (without attaching any existing bookings)
export const createNameOnlyProfile = async (req, res) => {
  try {
    const { name, password, phone, email } = req.body;

    if (!name || !String(name).trim() || String(name).trim().length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Full name is mandatory (at least 2 characters).',
      });
    }
    const cleanName = String(name).trim();

    if (!password || String(password).length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters long.',
      });
    }

    let cleanPhone = null;
    if (phone !== undefined && phone !== null && String(phone).trim() !== '') {
      cleanPhone = normalizePhone(String(phone));
      if (!isValidIndianPhone(cleanPhone)) {
        return res.status(400).json({
          success: false,
          message: 'Mobile number must be a valid 10-digit number.',
        });
      }
      const existingPhone = await User.findOne({
        $or: [
          { phone: cleanPhone },
          { phone: `+91${cleanPhone}` },
          { phone: `+91 ${cleanPhone}` },
        ],
      });
      if (existingPhone) {
        return res.status(409).json({
          success: false,
          message: 'This mobile number is already associated with an existing profile. Please claim that profile with OTP or sign in.',
        });
      }
    }

    let cleanEmail = null;
    if (email !== undefined && email !== null && String(email).trim() !== '') {
      cleanEmail = normalizeEmail(String(email));
      if (!isValidEmail(cleanEmail) || isPlaceholderEmail(cleanEmail)) {
        return res.status(400).json({
          success: false,
          message: 'Please enter a valid email address.',
        });
      }
      const existingEmail = await User.findOne({ email: cleanEmail });
      if (existingEmail) {
        return res.status(409).json({
          success: false,
          message: 'This email address is already associated with an existing profile. Please claim that profile with OTP or sign in.',
        });
      }
    }

    // Create standalone profile; never link or merge existing bookings by name
    const newUser = await User.create({
      name: cleanName,
      phone: cleanPhone,
      email: cleanEmail,
      password: String(password),
      role: 'customer',
      accountType: 'REGISTERED',
      isGuest: false,
      accountStatus: 'ACTIVE',
      isEmailVerified: false,
    });

    await ActivityLog.create({
      userId: newUser._id,
      userName: newUser.name,
      userRole: newUser.role,
      action: 'CLAIM_CREATE_NAME_PROFILE',
      category: 'AUTH',
      customerId: newUser._id,
      description: `Customer created a new standalone profile '${newUser.name}' via Claim Your Profile`,
      details: { userId: newUser._id, hasPhone: !!cleanPhone, hasEmail: !!cleanEmail },
      ipAddress: req.ip || '127.0.0.1',
    });

    const { token, session } = await createAuthSession(req, res, newUser);

    return res.status(201).json({
      success: true,
      message: 'New profile created successfully!',
      data: {
        token,
        user: newUser.toSafeObject(),
        session,
      },
    });
  } catch (err) {
    console.error('[createNameOnlyProfile Error]', err);
    if (err?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'A profile with that email or mobile number already exists.',
      });
    }
    return res.status(500).json({
      success: false,
      message: 'Failed to create profile',
      error: err.message,
    });
  }
};

// Customer Online: Forgot Password OTP Request
export const forgotPasswordRequestOtp = async (req, res) => {
  try {
    const { identifier } = req.body;
    if (!identifier || !String(identifier).trim()) {
      return res.status(400).json({ success: false, message: 'Please provide your mobile number or email.' });
    }

    const clean = String(identifier).trim();
    const isEmail = clean.includes('@');
    const cleanEmail = clean.toLowerCase();

    // Normalize phone number (strip non-digits, normalize 10-digit, 11-digit with 0, 12-digit with 91)
    const rawDigits = clean.replace(/\D/g, '');
    let cleanPhone = rawDigits;
    if (rawDigits.length === 12 && rawDigits.startsWith('91')) {
      cleanPhone = rawDigits.slice(2);
    } else if (rawDigits.length === 11 && rawDigits.startsWith('0')) {
      cleanPhone = rawDigits.slice(1);
    }

    let user = null;
    if (isEmail) {
      user = await User.findOne({ email: cleanEmail });
    } else {
      user = await User.findOne({
        $or: [
          { phone: cleanPhone },
          { phone: rawDigits },
          { phone: `+91${cleanPhone}` },
          { phone: `+91 ${cleanPhone}` },
        ],
      });
    }

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'No registered customer account found with this identifier. Please verify your email or mobile number.',
      });
    }

    // Role-based check: Staff/Admin accounts must use administrative reset mechanisms
    if (user.role && user.role !== ROLES.CUSTOMER) {
      return res.status(403).json({
        success: false,
        message: 'Staff and administrative accounts must use the official password reset link or contact system administration.',
      });
    }

    if (!user.email || !user.email.includes('@')) {
      return res.status(400).json({
        success: false,
        message: 'No registered email found for this account. Please contact lounge administration to reset your password.',
      });
    }

    // Check resend cooldown (60 seconds)
    const recentOtp = await OtpVerification.findOne({
      userId: user._id,
      purpose: 'PASSWORD_RESET',
      used: false,
    }).sort({ createdAt: -1 });

    if (recentOtp && new Date() < new Date(recentOtp.resendAvailableAt)) {
      const remainingSeconds = Math.ceil((new Date(recentOtp.resendAvailableAt).getTime() - Date.now()) / 1000);
      return res.status(429).json({
        success: false,
        message: `Please wait ${remainingSeconds} second(s) before requesting a new reset code.`,
        data: { remainingSeconds },
      });
    }

    // Invalidate prior OTPs
    await OtpVerification.updateMany(
      { userId: user._id, purpose: 'PASSWORD_RESET', used: false },
      { used: true }
    );

    // Generate secure 6-digit OTP and SHA-256 hash
    const otpCode = OtpVerification.generateNumericOtp();
    const otpHash = OtpVerification.hashOtp(otpCode);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes
    const resendAvailableAt = new Date(Date.now() + 60 * 1000); // 60s cooldown

    await OtpVerification.create({
      userId: user._id,
      email: user.email,
      otpHash,
      purpose: 'PASSWORD_RESET',
      expiresAt,
      resendAvailableAt,
      attempts: 0,
      maxAttempts: 5,
    });

    // Dispatch real OTP email via Resend
    const emailResult = await sendOtpEmail({
      email: user.email,
      name: user.name,
      otp: otpCode,
      purpose: 'PASSWORD_RESET',
      expiresMinutes: 5,
    });

    if (emailResult.notConfigured) {
      return res.status(503).json({
        success: false,
        message: 'Email verification service is currently unconfigured on the server.',
      });
    }

    await ActivityLog.create({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'PASSWORD_RESET_OTP_SENT',
      category: 'AUTH',
      details: { email: user.email },
      ipAddress: req.ip || '127.0.0.1',
    });

    // Masked destination email only
    res.status(200).json({
      success: true,
      message: `Password reset verification code sent to ${maskEmail(user.email)}.`,
      data: {
        userId: user._id,
        maskedEmail: maskEmail(user.email),
        resendCooldownSeconds: 60,
        expiresInSeconds: 300,
      },
    });
  } catch (err) {
    console.error('[forgotPasswordRequestOtp Error]', err);
    res.status(500).json({ success: false, message: 'Failed to request password reset OTP', error: err.message });
  }
};

// Customer Online: Forgot Password OTP Verify & Reset
export const forgotPasswordVerifyOtp = async (req, res) => {
  try {
    const { identifier, otp, newPassword, resetToken } = req.body;
    if (!identifier || !String(identifier).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Mobile number or email is required.',
      });
    }

    const clean = String(identifier).trim();
    const isEmail = clean.includes('@');
    const cleanEmail = clean.toLowerCase();
    const rawDigits = clean.replace(/\D/g, '');
    let cleanPhone = rawDigits;
    if (rawDigits.length === 12 && rawDigits.startsWith('91')) {
      cleanPhone = rawDigits.slice(2);
    } else if (rawDigits.length === 11 && rawDigits.startsWith('0')) {
      cleanPhone = rawDigits.slice(1);
    }

    let user = null;
    if (isEmail) {
      user = await User.findOne({ email: cleanEmail }).select('+password');
    } else {
      user = await User.findOne({
        $or: [
          { phone: cleanPhone },
          { phone: rawDigits },
          { phone: `+91${cleanPhone}` },
          { phone: `+91 ${cleanPhone}` },
        ],
      }).select('+password');
    }

    if (!user) {
      return res.status(404).json({ success: false, message: 'Account not found.' });
    }

    // Role check: Staff/Admin accounts must use administrative reset mechanisms
    if (user.role && user.role !== ROLES.CUSTOMER) {
      return res.status(403).json({
        success: false,
        message: 'Staff and administrative accounts must use the official password reset link.',
      });
    }

    // Branch A: Resetting password using verified resetToken (Multi-step Step 3)
    if (resetToken && newPassword) {
      if (newPassword.length < 6) {
        return res.status(400).json({
          success: false,
          message: 'Password must be at least 6 characters long.',
        });
      }

      const hashedToken = crypto.createHash('sha256').update(String(resetToken).trim()).digest('hex');
      const verifiedRecord = await OtpVerification.findOne({
        userId: user._id,
        purpose: 'PASSWORD_RESET',
        verified: true,
        used: false,
        approvalToken: hashedToken,
        expiresAt: { $gt: new Date() },
      }).sort({ createdAt: -1 });

      if (!verifiedRecord) {
        return res.status(400).json({
          success: false,
          message: 'Password reset verification has expired or is invalid. Please request a new code.',
        });
      }

      user.password = newPassword;
      await user.save();

      verifiedRecord.used = true;
      verifiedRecord.status = 'CONSUMED';
      await verifiedRecord.save();

      await ActivityLog.create({
        userId: user._id,
        userName: user.name,
        userRole: user.role,
        action: 'CUSTOMER_PASSWORD_RESET_SUCCESS',
        category: 'AUTH',
        customerId: user._id,
        description: `Customer '${user.name}' reset password online via email OTP challenge`,
        details: { userId: user._id, email: user.email },
        ipAddress: req.ip || '127.0.0.1',
      });

      if (user.email) {
        sendPasswordResetConfirmationEmail({ user }).catch((err) =>
          console.error('[OTP Reset Confirmation Email Error]:', err.message)
        );
      }

      return res.status(200).json({
        success: true,
        message: 'Password reset successfully! You can now log in with your new password.',
      });
    }

    // For OTP verification: validate OTP format
    if (!otp) {
      return res.status(400).json({
        success: false,
        message: '6-digit verification code is required.',
      });
    }

    const cleanOtp = String(otp).trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      return res.status(400).json({
        success: false,
        message: 'Verification code must be exactly 6 digits.',
      });
    }

    const record = await OtpVerification.findOne({
      userId: user._id,
      purpose: 'PASSWORD_RESET',
      used: false,
    }).select('+otpHash').sort({ createdAt: -1 });

    if (!record) {
      return res.status(400).json({
        success: false,
        message: 'No active password reset verification found. Please request a new code.',
      });
    }

    // 1. Enforce 5-minute expiry
    if (new Date() > new Date(record.expiresAt)) {
      record.used = true;
      await record.save();
      return res.status(400).json({
        success: false,
        message: 'Verification code has expired (5-minute limit). Please request a new code.',
      });
    }

    // 2. Enforce maximum 5 attempts
    if (record.attempts >= record.maxAttempts) {
      record.used = true;
      await record.save();
      return res.status(429).json({
        success: false,
        message: 'Too many incorrect attempts (5/5). Please request a new reset code.',
      });
    }

    // 3. Constant-time comparison
    const isValid = record.verifyOtp(cleanOtp);
    if (!isValid) {
      record.attempts += 1;
      if (record.attempts >= record.maxAttempts) {
        record.used = true;
        await record.save();
        return res.status(429).json({
          success: false,
          message: 'Too many incorrect attempts (5/5). Please request a new reset code.',
        });
      }
      await record.save();
      const remaining = record.maxAttempts - record.attempts;
      return res.status(400).json({
        success: false,
        message: `Invalid verification code. ${remaining} attempt(s) remaining.`,
      });
    }

    // Branch B: Single-step verify & set new password (when newPassword is provided along with otp)
    if (newPassword) {
      if (newPassword.length < 6) {
        return res.status(400).json({
          success: false,
          message: 'Password must be at least 6 characters long.',
        });
      }

      record.verified = true;
      record.used = true;
      record.status = 'CONSUMED';
      await record.save();

      user.password = newPassword;
      await user.save();

      await revokeAllTrustedDevicesForUser(user._id, 'PASSWORD_RESET');
      await revokeAllUserSessions(user._id, 'PASSWORD_RESET');
      clearTrustedDeviceCookie(req, res);

      await ActivityLog.create({
        userId: user._id,
        userName: user.name,
        userRole: user.role,
        action: 'CUSTOMER_PASSWORD_RESET_SUCCESS',
        category: 'AUTH',
        customerId: user._id,
        description: `Customer '${user.name}' reset password online via email OTP`,
        details: { userId: user._id, email: user.email },
        ipAddress: req.ip || '127.0.0.1',
      });

      if (user.email) {
        sendPasswordResetConfirmationEmail({ user }).catch((err) =>
          console.error('[OTP Reset Confirmation Email Error]:', err.message)
        );
      }

      return res.status(200).json({
        success: true,
        message: 'Password reset successfully! You can now log in with your new password.',
      });
    }

    // Branch C: Verify OTP alone (Step 2) -> generate secure resetToken for Step 3
    const generatedToken = crypto.randomBytes(32).toString('hex');
    const hashedApproval = crypto.createHash('sha256').update(generatedToken).digest('hex');

    record.verified = true;
    record.approvalToken = hashedApproval;
    await record.save();

    return res.status(200).json({
      success: true,
      message: 'Verification code verified successfully. Please enter your new password.',
      data: {
        resetToken: generatedToken,
        maskedEmail: maskEmail(user.email),
      },
    });
  } catch (err) {
    console.error('[forgotPasswordVerifyOtp Error]', err);
    res.status(500).json({ success: false, message: 'Failed to reset password', error: err.message });
  }
};

// Customer Online: Request Password Reset via Email Link (Secure single-use crypto token)
export const requestPasswordResetEmail = async (req, res) => {
  try {
    const { email } = req.body;
    if (!email || !email.trim()) {
      return res.status(400).json({ success: false, message: 'Please provide an email address.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const user = await User.findOne({ email: cleanEmail });

    // Always respond with identical message to avoid revealing account existence
    if (!user || user.accountStatus === 'SUSPENDED' || user.accountStatus === 'DEACTIVATED') {
      return res.status(200).json({
        success: true,
        message: 'If an account exists with this email address, a password reset link has been dispatched.',
      });
    }

    // Generate secure random token and store hash in DB with 1 hour expiration
    const resetToken = user.createPasswordResetToken();
    await user.save({ validateBeforeSave: false });

    // Use centralized getPasswordResetUrl pointing to production deployed frontend or local dev
    const resetUrl = getPasswordResetUrl(resetToken, req);

    // Dispatch email (token is safely embedded inside the resetUrl, never exposed in plain text)
    sendPasswordResetEmail({
      user,
      resetUrl,
    }).catch((err) => console.error('[Password Reset Email Error]:', err.message));

    await ActivityLog.create({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'PASSWORD_RESET_REQUESTED_EMAIL',
      category: 'AUTH',
      customerId: user._id,
      description: `Password reset link requested for customer ${user.email}`,
      details: { email: user.email },
      ipAddress: req.ip || '127.0.0.1',
    });

    return res.status(200).json({
      success: true,
      message: 'If an account exists with this email address, a password reset link has been dispatched.',
    });
  } catch (err) {
    console.error('[Request Password Reset Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to process password reset request.' });
  }
};

// Customer Online: Verify Token and Set New Password
export const resetPasswordWithEmailToken = async (req, res) => {
  try {
    const { token, newPassword } = req.body;
    if (!token || !token.trim()) {
      return res.status(400).json({ success: false, message: 'Password reset token is required.' });
    }

    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters long.' });
    }

    const hashedToken = crypto.createHash('sha256').update(token.trim()).digest('hex');

    const user = await User.findOne({
      passwordResetToken: hashedToken,
      passwordResetExpires: { $gt: new Date() },
    }).select('+password +passwordResetToken +passwordResetExpires');

    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'Password reset link is invalid or has expired. Please request a new link.',
      });
    }

    user.password = newPassword;
    user.passwordResetToken = null;
    user.passwordResetExpires = null;
    await user.save();

    await revokeAllTrustedDevicesForUser(user._id, 'PASSWORD_RESET');
    await revokeAllUserSessions(user._id, 'PASSWORD_RESET');
    clearTrustedDeviceCookie(req, res);

    // Send confirmation email
    if (user.email) {
      sendPasswordResetConfirmationEmail({ user }).catch((err) =>
        console.error('[Password Reset Confirmation Email Error]:', err.message)
      );
    }

    await ActivityLog.create({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'PASSWORD_RESET_SUCCESS_EMAIL',
      category: 'AUTH',
      customerId: user._id,
      description: `Customer ${user.name} successfully reset password via secure email link`,
      details: { email: user.email, phone: user.phone },
      ipAddress: req.ip || '127.0.0.1',
    });

    return res.status(200).json({
      success: true,
      message: 'Your password has been reset successfully! You can now log in with your new password.',
    });
  } catch (err) {
    console.error('[Reset Password Token Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to reset password.' });
  }
};

/**
 * GET /api/auth/trusted-device/status
 * Checks whether the current browser holds a valid, non-revoked, non-expired trusted-device cookie.
 * Does NOT expose any user identity, token, or device ID.
 */
export const getTrustedDeviceStatus = async (req, res) => {
  try {
    const rawToken = getTrustedDeviceTokenFromRequest(req);
    if (!rawToken) {
      return res.status(200).json({
        success: true,
        data: { hasTrustedCookie: false },
      });
    }

    const tokenHash = TrustedDevice.hashToken(rawToken);
    const exists = await TrustedDevice.exists({
      tokenHash,
      revoked: false,
      expiresAt: { $gt: new Date() },
    });

    return res.status(200).json({
      success: true,
      data: { hasTrustedCookie: Boolean(exists) },
    });
  } catch {
    return res.status(200).json({
      success: true,
      data: { hasTrustedCookie: false },
    });
  }
};

/**
 * POST /api/auth/refresh
 * Silently refreshes access JWT using HttpOnly refresh cookie, enforcing sliding (7d) & absolute (20d) limits.
 */
export const refreshSession = async (req, res) => {
  try {
    const result = await refreshAuthSession(req, res);
    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    return res.status(err.statusCode || 401).json({
      success: false,
      code: err.code || 'SESSION_EXPIRED',
      message: err.message || 'Your session has expired. Please log in again.',
    });
  }
};

/**
 * POST /api/auth/logout
 * Immediately revokes the current server-side session & clears refresh cookie,
 * while preserving Remember This Device registration.
 */
export const logout = async (req, res) => {
  try {
    let sid = null;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const decoded = jwt.verify(
          authHeader.split(' ')[1],
          process.env.JWT_SECRET || 'nexus_gaming_lounge_secret_fallback',
          { algorithms: ['HS256'], ignoreExpiration: true }
        );
        sid = decoded?.sid || null;
      } catch {
        // Ignore invalid bearer token on logout; refresh cookie still revokes session
      }
    }

    await revokeCurrentSession(req, res, sid);

    return res.status(200).json({
      success: true,
      message: 'Logged out successfully.',
    });
  } catch {
    return res.status(200).json({
      success: true,
      message: 'Logged out successfully.',
    });
  }
};
