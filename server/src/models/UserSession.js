import mongoose from 'mongoose';
import crypto from 'crypto';

const userSessionSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    role: {
      type: String,
      enum: ['customer', 'receptionist', 'admin'],
      required: true,
      index: true,
    },
    refreshTokenHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
      select: false,
    },
    previousRefreshTokenHash: {
      type: String,
      default: null,
      select: false,
      index: true,
    },
    rotatedAt: {
      type: Date,
      default: null,
    },
    lastActivityAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
    slidingExpiresAt: {
      type: Date,
      required: true,
      index: true,
    },
    absoluteExpiresAt: {
      type: Date,
      required: true,
      immutable: true,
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
    },
    userAgent: {
      type: String,
      default: '',
      maxlength: 200,
    },
  },
  {
    timestamps: true,
  }
);

userSessionSchema.index({ user: 1, revoked: 1, absoluteExpiresAt: 1 });

userSessionSchema.statics.generateRefreshToken = function () {
  return crypto.randomBytes(32).toString('hex');
};

userSessionSchema.statics.hashRefreshToken = function (rawToken) {
  const pepper = process.env.SESSION_SECRET || process.env.JWT_SECRET || '';
  if (pepper) {
    return crypto.createHmac('sha256', pepper).update(String(rawToken)).digest('hex');
  }
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
};

userSessionSchema.statics.compareHashes = function (hashA, hashB) {
  if (!hashA || !hashB || hashA.length !== hashB.length) return false;
  try {
    const a = Buffer.from(hashA, 'hex');
    const b = Buffer.from(hashB, 'hex');
    if (a.length === 0 || a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
};

const UserSession = mongoose.model('UserSession', userSessionSchema);
export default UserSession;
