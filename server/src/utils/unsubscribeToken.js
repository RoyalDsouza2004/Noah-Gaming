import crypto from 'crypto';

const UNSUBSCRIBE_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days

function getSigningSecret() {
  const secret = process.env.UNSUBSCRIBE_SECRET || process.env.JWT_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('UNSUBSCRIBE_SECRET or JWT_SECRET must be configured in production');
  }
  return 'noah_gaming_dev_unsubscribe_secret';
}

/**
 * Creates an HMAC-SHA256 signed marketing unsubscribe token bound strictly to the recipient email.
 * Never exposes userId and prevents tampering with another user's email.
 */
export function createUnsubscribeToken(email) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const payload = {
    email: normalizedEmail,
    purpose: 'MARKETING_UNSUBSCRIBE',
    iat: Date.now(),
    exp: Date.now() + UNSUBSCRIBE_TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

/**
 * Verifies a signed marketing unsubscribe token using constant-time comparison.
 */
export function verifyUnsubscribeToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    return { valid: false, reason: 'INVALID_FORMAT' };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 2) {
    return { valid: false, reason: 'INVALID_FORMAT' };
  }
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', getSigningSecret()).update(encoded).digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return { valid: false, reason: 'INVALID_SIGNATURE' };
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (payload.purpose !== 'MARKETING_UNSUBSCRIBE' || !payload.email) {
      return { valid: false, reason: 'INVALID_PAYLOAD' };
    }
    if (typeof payload.exp !== 'number' || Date.now() > payload.exp) {
      return { valid: false, reason: 'EXPIRED' };
    }
    return { valid: true, email: String(payload.email).trim().toLowerCase() };
  } catch {
    return { valid: false, reason: 'INVALID_JSON' };
  }
}
