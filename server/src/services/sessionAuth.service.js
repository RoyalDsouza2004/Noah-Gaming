import jwt from 'jsonwebtoken';
import UserSession from '../models/UserSession.js';
import User from '../models/User.js';
import { ROLES } from '../config/constants.js';
import { parseCookies, getTrustedDeviceCookieOptions } from './trustedDevice.service.js';

export const REFRESH_COOKIE_NAME = 'noah_refresh_token';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const CONCURRENT_ROTATION_GRACE_MS = 15 * 1000; // 15s grace for parallel requests

/**
 * Role-based session policy (determined strictly on backend):
 * - Customer: 7-day sliding expiry, 20-day absolute maximum
 * - Admin & Front Desk: stricter 12-hour sliding expiry, 24-hour absolute maximum
 */
export function getSessionPolicyForRole(role) {
  if (role === ROLES.ADMIN || role === ROLES.RECEPTIONIST) {
    return {
      slidingMs: 12 * HOUR_MS,
      absoluteMs: 24 * HOUR_MS,
      accessJwtExpiresIn: '12h',
    };
  }
  return {
    slidingMs: 7 * DAY_MS,
    absoluteMs: 20 * DAY_MS,
    accessJwtExpiresIn: '7d',
  };
}

export function getRefreshTokenFromRequest(req) {
  const cookies = parseCookies(req?.headers?.cookie || '');
  const raw = cookies[REFRESH_COOKIE_NAME];
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^[a-f0-9]{64}$/i.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

export function setRefreshCookie(req, res, rawToken, maxAgeMs) {
  const options = getTrustedDeviceCookieOptions(req, Math.max(0, maxAgeMs));
  res.cookie(REFRESH_COOKIE_NAME, rawToken, options);
}

export function clearRefreshCookie(req, res) {
  const options = getTrustedDeviceCookieOptions(req, 0);
  const { maxAge, ...clearOpts } = options;
  res.clearCookie(REFRESH_COOKIE_NAME, clearOpts);
}

export function signSessionAccessToken(user, session) {
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret && process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be configured in production');
  }
  const policy = getSessionPolicyForRole(user.role);
  const payload = {
    id: user._id,
    sid: session._id.toString(),
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    isPrimaryAdmin: Boolean(user.isPrimaryAdmin),
    accountType: user.accountType || 'REGISTERED',
    isGuest: !!user.isGuest,
  };
  return jwt.sign(payload, jwtSecret || 'nexus_gaming_lounge_secret_fallback', {
    algorithm: 'HS256',
    expiresIn: policy.accessJwtExpiresIn,
  });
}

/**
 * Creates a new persistent server-side session and issues HttpOnly refresh cookie + access JWT.
 */
export async function createAuthSession(req, res, user) {
  const now = new Date();
  const policy = getSessionPolicyForRole(user.role);
  const rawRefreshToken = UserSession.generateRefreshToken();
  const refreshTokenHash = UserSession.hashRefreshToken(rawRefreshToken);

  const slidingExpiresAt = new Date(now.getTime() + policy.slidingMs);
  const absoluteExpiresAt = new Date(now.getTime() + policy.absoluteMs);
  const effectiveMaxAge = Math.min(policy.slidingMs, policy.absoluteMs);

  const session = await UserSession.create({
    user: user._id,
    role: user.role,
    refreshTokenHash,
    lastActivityAt: now,
    slidingExpiresAt,
    absoluteExpiresAt,
    revoked: false,
    userAgent: String(req?.headers?.['user-agent'] || '').slice(0, 200),
  });

  if (res) {
    setRefreshCookie(req, res, rawRefreshToken, effectiveMaxAge);
  }

  const token = signSessionAccessToken(user, session);
  return {
    token,
    session: {
      id: session._id,
      slidingExpiresAt: session.slidingExpiresAt,
      absoluteExpiresAt: session.absoluteExpiresAt,
    },
  };
}

/**
 * Validates and refreshes a session via HttpOnly refresh cookie.
 * Enforces both sliding (7d) and immutable absolute (20d) expiration, rotates token, and detects replay.
 */
export async function refreshAuthSession(req, res) {
  const rawToken = getRefreshTokenFromRequest(req);
  if (!rawToken) {
    const err = new Error('Your session has expired. Please log in again.');
    err.statusCode = 401;
    err.code = 'SESSION_EXPIRED';
    throw err;
  }

  const incomingHash = UserSession.hashRefreshToken(rawToken);
  const now = new Date();

  let session = await UserSession.findOne({ refreshTokenHash: incomingHash }).select(
    '+refreshTokenHash +previousRefreshTokenHash'
  );
  let matchedPrevious = false;

  if (!session) {
    session = await UserSession.findOne({ previousRefreshTokenHash: incomingHash }).select(
      '+refreshTokenHash +previousRefreshTokenHash'
    );
    matchedPrevious = Boolean(session);
  }

  if (!session) {
    clearRefreshCookie(req, res);
    const err = new Error('Your session has expired. Please log in again.');
    err.statusCode = 401;
    err.code = 'SESSION_EXPIRED';
    throw err;
  }

  if (session.revoked) {
    clearRefreshCookie(req, res);
    const err = new Error('Your session has expired. Please log in again.');
    err.statusCode = 401;
    err.code = 'SESSION_REVOKED';
    throw err;
  }

  // Enforce immutable absolute expiration (20d for customer, 24h for staff)
  if (now > new Date(session.absoluteExpiresAt)) {
    session.revoked = true;
    session.revokedAt = now;
    session.revokedReason = 'ABSOLUTE_EXPIRY';
    await session.save();
    clearRefreshCookie(req, res);
    const err = new Error('Your session has reached its maximum lifetime. Please log in again.');
    err.statusCode = 401;
    err.code = 'SESSION_EXPIRED';
    throw err;
  }

  // Enforce sliding inactivity expiration (7d for customer, 12h for staff)
  if (now > new Date(session.slidingExpiresAt)) {
    session.revoked = true;
    session.revokedAt = now;
    session.revokedReason = 'SLIDING_EXPIRY';
    await session.save();
    clearRefreshCookie(req, res);
    const err = new Error('Your session has expired due to inactivity. Please log in again.');
    err.statusCode = 401;
    err.code = 'SESSION_EXPIRED';
    throw err;
  }

  const user = await User.findById(session.user);
  if (!user || !user.isActive || user.accountStatus !== 'ACTIVE') {
    session.revoked = true;
    session.revokedAt = now;
    session.revokedReason = 'ACCOUNT_INACTIVE';
    await session.save();
    clearRefreshCookie(req, res);
    const err = new Error('Your account is inactive. Please contact support.');
    err.statusCode = 401;
    err.code = 'ACCOUNT_INACTIVE';
    throw err;
  }

  // Concurrent-request grace vs refresh-token replay detection
  if (matchedPrevious) {
    const withinGrace =
      session.rotatedAt && now.getTime() - new Date(session.rotatedAt).getTime() <= CONCURRENT_ROTATION_GRACE_MS;

    if (!withinGrace) {
      // Stale previous token replayed outside concurrent grace window -> revoke entire session!
      session.revoked = true;
      session.revokedAt = now;
      session.revokedReason = 'REPLAY_DETECTED';
      await session.save();
      clearRefreshCookie(req, res);
      const err = new Error('Session security alert: please log in again.');
      err.statusCode = 401;
      err.code = 'SESSION_REVOKED';
      throw err;
    }

    // Within 15s concurrent-request grace: issue fresh access token without invalidating the rotated refresh token
    const token = signSessionAccessToken(user, session);
    return {
      token,
      user: user.toSafeObject(),
      session: {
        id: session._id,
        slidingExpiresAt: session.slidingExpiresAt,
        absoluteExpiresAt: session.absoluteExpiresAt,
      },
    };
  }

  // Rotate refresh token and advance sliding expiry (clamped to immutable absoluteExpiresAt)
  const policy = getSessionPolicyForRole(user.role);
  const nextRawToken = UserSession.generateRefreshToken();
  const nextHash = UserSession.hashRefreshToken(nextRawToken);
  const nextSliding = new Date(
    Math.min(now.getTime() + policy.slidingMs, new Date(session.absoluteExpiresAt).getTime())
  );

  session.previousRefreshTokenHash = session.refreshTokenHash;
  session.refreshTokenHash = nextHash;
  session.rotatedAt = now;
  session.lastActivityAt = now;
  session.slidingExpiresAt = nextSliding;
  await session.save();

  const remainingCookieMs = Math.min(
    nextSliding.getTime() - now.getTime(),
    new Date(session.absoluteExpiresAt).getTime() - now.getTime()
  );
  setRefreshCookie(req, res, nextRawToken, remainingCookieMs);

  const token = signSessionAccessToken(user, session);
  return {
    token,
    user: user.toSafeObject(),
    session: {
      id: session._id,
      slidingExpiresAt: session.slidingExpiresAt,
      absoluteExpiresAt: session.absoluteExpiresAt,
    },
  };
}

/**
 * Revokes a single session on manual logout (by refresh cookie and/or sid from Bearer JWT).
 */
export async function revokeCurrentSession(req, res, sid = null) {
  const now = new Date();
  const rawToken = getRefreshTokenFromRequest(req);
  const orConditions = [];

  if (sid) {
    orConditions.push({ _id: sid });
  }
  if (rawToken) {
    const hash = UserSession.hashRefreshToken(rawToken);
    orConditions.push({ refreshTokenHash: hash }, { previousRefreshTokenHash: hash });
  }

  if (orConditions.length > 0) {
    await UserSession.updateMany(
      { $or: orConditions, revoked: false },
      { $set: { revoked: true, revokedAt: now, revokedReason: 'LOGOUT' } }
    );
  }

  if (res) {
    clearRefreshCookie(req, res);
  }
}

/**
 * Revokes all active sessions for a user (password change, password reset, account deactivation).
 */
export async function revokeAllUserSessions(userId, reason = 'SECURITY_POLICY') {
  if (!userId) return 0;
  const result = await UserSession.updateMany(
    { user: userId, revoked: false },
    { $set: { revoked: true, revokedAt: new Date(), revokedReason: reason } }
  );
  return result.modifiedCount || 0;
}
