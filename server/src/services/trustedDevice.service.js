import TrustedDevice from '../models/TrustedDevice.js';
import { ROLES } from '../config/constants.js';

export const TRUSTED_DEVICE_COOKIE_NAME = 'noah_trusted_device';
export const TRUSTED_DEVICE_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 days persistent trust

/**
 * Parses cookie header into a key-value map without external dependencies.
 */
export function parseCookies(cookieHeader = '') {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

/**
 * Extracts raw trusted-device token from request cookies if well-formed (64 hex chars).
 */
export function getTrustedDeviceTokenFromRequest(req) {
  const cookies = parseCookies(req?.headers?.cookie || '');
  const raw = cookies[TRUSTED_DEVICE_COOKIE_NAME];
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^[a-f0-9]{64}$/i.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

/**
 * Determines secure cookie options compatible with both local HTTP dev and HTTPS production (Vercel + Render).
 */
export function getTrustedDeviceCookieOptions(req, maxAgeMs = TRUSTED_DEVICE_TTL_MS) {
  const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '').toLowerCase();
  const isHttps = Boolean(req?.secure || forwardedProto === 'https');
  const isProduction = process.env.NODE_ENV === 'production';
  const useSecure = isProduction || isHttps;

  return {
    httpOnly: true,
    secure: useSecure,
    sameSite: useSecure ? 'none' : 'lax',
    path: '/api',
    maxAge: maxAgeMs,
  };
}

export function setTrustedDeviceCookie(req, res, rawToken) {
  const options = getTrustedDeviceCookieOptions(req, TRUSTED_DEVICE_TTL_MS);
  res.cookie(TRUSTED_DEVICE_COOKIE_NAME, rawToken, options);
}

export function clearTrustedDeviceCookie(req, res) {
  const options = getTrustedDeviceCookieOptions(req, 0);
  const { maxAge, ...clearOpts } = options;
  res.clearCookie(TRUSTED_DEVICE_COOKIE_NAME, clearOpts);
}

/**
 * Extracts human-friendly browser, OS, and device type from User-Agent without storing raw UA strings.
 */
export function parseDeviceMetadata(userAgent = '') {
  const ua = String(userAgent || '');

  let browser = 'Unknown Browser';
  if (/Edg\//i.test(ua)) browser = 'Microsoft Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/SamsungBrowser/i.test(ua)) browser = 'Samsung Internet';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/CriOS\//i.test(ua)) browser = 'Chrome (iOS)';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome|Chromium/i.test(ua)) browser = 'Safari';

  let os = 'Unknown OS';
  if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let deviceType = 'desktop';
  if (/iPad|Tablet/i.test(ua)) deviceType = 'tablet';
  else if (/Mobile|iPhone|iPod|Android/i.test(ua)) deviceType = 'mobile';
  else if (!ua) deviceType = 'unknown';

  const deviceName =
    browser !== 'Unknown Browser' && os !== 'Unknown OS'
      ? `${browser} on ${os}`
      : browser !== 'Unknown Browser'
      ? browser
      : os !== 'Unknown OS'
      ? `Browser on ${os}`
      : 'Recognized Device';

  return { browser, os, deviceType, deviceName };
}

/**
 * Validates an incoming trusted-device cookie for a specific customer account and rotates the token on success.
 * Never authenticates Staff/Admin or inactive/unverified accounts.
 */
export async function validateAndRotateTrustedDevice(req, res, user) {
  if (!user || user.role !== ROLES.CUSTOMER) return null;
  if (!user.isActive || user.accountStatus !== 'ACTIVE') return null;

  const rawToken = getTrustedDeviceTokenFromRequest(req);
  if (!rawToken) return null;

  const incomingHash = TrustedDevice.hashToken(rawToken);
  const device = await TrustedDevice.findOne({
    user: user._id,
    tokenHash: incomingHash,
    revoked: false,
    expiresAt: { $gt: new Date() },
  }).select('+tokenHash');

  if (!device) return null;

  if (!TrustedDevice.compareTokenHashes(device.tokenHash, incomingHash)) {
    return null;
  }

  // Rotate token on every trusted login so old tokens can never be replayed
  const nextRawToken = TrustedDevice.generateRawToken();
  const nextHash = TrustedDevice.hashToken(nextRawToken);
  const meta = parseDeviceMetadata(req?.headers?.['user-agent']);

  device.tokenHash = nextHash;
  device.lastUsedAt = new Date();
  device.expiresAt = new Date(Date.now() + TRUSTED_DEVICE_TTL_MS);
  device.browser = meta.browser;
  device.os = meta.os;
  device.deviceType = meta.deviceType;
  device.deviceName = meta.deviceName;
  await device.save();

  setTrustedDeviceCookie(req, res, nextRawToken);
  return device;
}

/**
 * Issues a new trusted-device record and sets its persistent HttpOnly cookie for a customer after OTP verification.
 * Reuses/rotates an existing non-revoked record for the same user+cookie to prevent duplicate records.
 */
export async function issueTrustedDevice(req, res, user) {
  if (!user || user.role !== ROLES.CUSTOMER) return null;
  if (!user.isActive || user.accountStatus !== 'ACTIVE') return null;

  const meta = parseDeviceMetadata(req?.headers?.['user-agent']);
  const newRawToken = TrustedDevice.generateRawToken();
  const newHash = TrustedDevice.hashToken(newRawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + TRUSTED_DEVICE_TTL_MS);

  // If this browser already had a trusted cookie for this exact customer, update that record instead of duplicating
  const existingRaw = getTrustedDeviceTokenFromRequest(req);
  if (existingRaw) {
    const existingHash = TrustedDevice.hashToken(existingRaw);
    const existingDevice = await TrustedDevice.findOne({
      user: user._id,
      tokenHash: existingHash,
      revoked: false,
    }).select('+tokenHash');

    if (existingDevice) {
      existingDevice.tokenHash = newHash;
      existingDevice.lastUsedAt = now;
      existingDevice.expiresAt = expiresAt;
      existingDevice.browser = meta.browser;
      existingDevice.os = meta.os;
      existingDevice.deviceType = meta.deviceType;
      existingDevice.deviceName = meta.deviceName;
      await existingDevice.save();
      setTrustedDeviceCookie(req, res, newRawToken);
      return existingDevice;
    }
  }

  const device = await TrustedDevice.create({
    user: user._id,
    tokenHash: newHash,
    deviceName: meta.deviceName,
    browser: meta.browser,
    os: meta.os,
    deviceType: meta.deviceType,
    trustedAt: now,
    lastUsedAt: now,
    expiresAt,
    revoked: false,
  });

  setTrustedDeviceCookie(req, res, newRawToken);
  return device;
}

/**
 * Revokes all trusted devices for a user (e.g. password change/reset, account deactivation, or Revoke All).
 */
export async function revokeAllTrustedDevicesForUser(userId, reason = 'SECURITY_POLICY') {
  if (!userId) return 0;
  const result = await TrustedDevice.updateMany(
    { user: userId, revoked: false },
    {
      $set: {
        revoked: true,
        revokedAt: new Date(),
        revokedReason: reason,
      },
    }
  );
  return result.modifiedCount || 0;
}
