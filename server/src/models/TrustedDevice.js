import mongoose from 'mongoose';
import crypto from 'crypto';

const trustedDeviceSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    tokenHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
      select: false,
    },
    deviceName: {
      type: String,
      default: 'Unknown Browser',
      trim: true,
      maxlength: 120,
    },
    browser: {
      type: String,
      default: 'Unknown Browser',
      trim: true,
      maxlength: 60,
    },
    os: {
      type: String,
      default: 'Unknown OS',
      trim: true,
      maxlength: 60,
    },
    deviceType: {
      type: String,
      enum: ['desktop', 'mobile', 'tablet', 'unknown'],
      default: 'unknown',
    },
    trustedAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
    lastUsedAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
    revoked: {
      type: Boolean,
      default: false,
      index: true,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    revokedReason: {
      type: String,
      default: '',
      trim: true,
      maxlength: 80,
    },
  },
  {
    timestamps: true,
  }
);

trustedDeviceSchema.index({ user: 1, revoked: 1, expiresAt: 1 });

/**
 * Generates a cryptographically secure 256-bit random token (64 hex chars).
 */
trustedDeviceSchema.statics.generateRawToken = function () {
  return crypto.randomBytes(32).toString('hex');
};

/**
 * Computes a SHA-256 hash of the raw trusted-device token.
 * Optionally uses a server-side pepper from environment variables when configured.
 */
trustedDeviceSchema.statics.hashToken = function (rawToken) {
  const pepper = process.env.TRUSTED_DEVICE_SECRET || '';
  if (pepper) {
    return crypto.createHmac('sha256', pepper).update(String(rawToken)).digest('hex');
  }
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
};

/**
 * Constant-time comparison of two hex-encoded token hashes.
 */
trustedDeviceSchema.statics.compareTokenHashes = function (hashA, hashB) {
  if (!hashA || !hashB || hashA.length !== hashB.length) return false;
  try {
    const bufA = Buffer.from(hashA, 'hex');
    const bufB = Buffer.from(hashB, 'hex');
    if (bufA.length === 0 || bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
};

const TrustedDevice = mongoose.model('TrustedDevice', trustedDeviceSchema);
export default TrustedDevice;
