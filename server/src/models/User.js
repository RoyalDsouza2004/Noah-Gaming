import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { ROLES } from '../config/constants.js';

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Full name is required'],
      trim: true,
      maxlength: [100, 'Name cannot exceed 100 characters'],
    },
    email: {
      type: String,
      required: false,
      default: null,
      lowercase: true,
      trim: true,
      set: (v) => (v && String(v).trim() ? String(v).trim().toLowerCase() : null),
      validate: {
        validator: (v) => v === null || v === undefined || /^\S+@\S+\.\S+$/.test(v),
        message: 'Please provide a valid email address',
      },
    },
    phone: {
      type: String,
      required: false,
      default: null,
      trim: true,
      set: (v) => (v && String(v).trim() ? String(v).trim() : null),
      validate: {
        validator: (v) => v === null || v === undefined || /^[0-9]{10}$/.test(v),
        message: 'Mobile number must be a valid 10-digit number',
      },
    },
    customerId: {
      type: String,
      unique: true,
      sparse: true,
      index: true,
      trim: true,
    },
    profilePicture: {
      type: String,
      default: '',
    },
    profilePicturePublicId: {
      type: String,
      default: '',
      trim: true,
    },
    accountType: {
      type: String,
      enum: ['GUEST', 'REGISTERED'],
      default: 'REGISTERED',
      index: true,
    },
    isGuest: {
      type: Boolean,
      default: false,
      index: true,
    },
    guestConvertedAt: {
      type: Date,
      default: null,
    },
    guestConvertedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    accountStatus: {
      type: String,
      enum: ['ACTIVE', 'INACTIVE', 'SUSPENDED', 'DEACTIVATED', 'PENDING_VERIFICATION', 'PENDING_PARENTAL_CONSENT'],
      default: 'ACTIVE',
      index: true,
      set: (v) => v ? v.toUpperCase() : 'ACTIVE',
    },
    dateOfBirth: {
      type: Date,
      default: null,
      select: false, // Never expose DOB in standard queries or public/customer responses
    },
    ageVerification: {
      status: {
        type: String,
        enum: ['UNVERIFIED', 'ADULT_VERIFIED', 'MINOR_PENDING_CONSENT', 'MINOR_CONSENT_VERIFIED', 'CONSENT_WITHDRAWN'],
        default: 'UNVERIFIED',
      },
      verifiedAt: { type: Date, default: null },
      method: { type: String, default: '' },
    },
    marketingOptIn: {
      type: Boolean,
      default: false,
    },
    marketingOptInUpdatedAt: {
      type: Date,
      default: null,
    },
    isEmailVerified: {
      type: Boolean,
      default: false,
      index: true,
    },
    emailVerificationMethod: {
      type: String,
      enum: ['email_otp', 'admin_assisted', 'none'],
      default: 'none',
    },
    notes: {
      type: String,
      default: '',
    },
    conversionOtp: {
      code: { type: String, default: null },
      expiresAt: { type: Date, default: null },
      attempts: { type: Number, default: 0 },
    },
    passwordResetOtp: {
      code: { type: String, default: null },
      expiresAt: { type: Date, default: null },
      attempts: { type: Number, default: 0 },
    },
    passwordResetToken: {
      type: String,
      default: null,
      select: false,
    },
    passwordResetExpires: {
      type: Date,
      default: null,
    },
    mergedInto: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    mergedAt: {
      type: Date,
      default: null,
    },
    password: {
      type: String,
      required: false,
      select: false, // Do not return password by default
    },
    role: {
      type: String,
      enum: Object.values(ROLES),
      default: ROLES.CUSTOMER,
      index: true,
    },
    isPrimaryAdmin: {
      type: Boolean,
      default: false,
    },
    membership: {
      status: {
        type: String,
        enum: ['none', 'active', 'expired', 'suspended', 'NONE', 'ACTIVE', 'EXPIRED', 'SUSPENDED'],
        default: 'NONE',
        set: (v) => v ? v.toUpperCase() : 'NONE',
      },
      planId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'MembershipPlan',
        default: null,
      },
      subscriptionId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'MembershipSubscription',
        default: null,
      },
      expiresAt: {
        type: Date,
        default: null,
      },
      dailyUsageMinutesUsed: {
        type: Number,
        default: 0,
      },
      lastUsageDate: {
        type: String,
        default: '',
      },
      remainingHours: {
        type: Number,
        default: 0,
      },
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    lastLogin: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Enforce uniqueness only on non-empty string email and phone values (allows null/omitted for staff-created records)
userSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: 'string' } } }
);
userSchema.index(
  { phone: 1 },
  { unique: true, partialFilterExpression: { phone: { $type: 'string' } } }
);

// Enforce at most ONE primary administrator in the entire database
userSchema.index(
  { isPrimaryAdmin: 1 },
  { unique: true, partialFilterExpression: { isPrimaryAdmin: true } }
);

// Pre-save hook: auto-assign customerId, sync isGuest flag, and hash password
userSchema.pre('save', async function (next) {
  if (this.accountType === 'GUEST') {
    this.isGuest = true;
  } else {
    this.isGuest = false;
  }

  if (!this.customerId && this.role === ROLES.CUSTOMER) {
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const rand = Math.floor(1000 + Math.random() * 9000);
    this.customerId = `CUST-${dateStr}-${rand}`;
  }

  if (!this.password && this.isGuest) {
    // Generate an unusable internal random password for guests until they convert
    this.password = `GuestPass_${Math.random().toString(36).slice(2)}!${Date.now()}`;
  }

  if (!this.isModified('password') || !this.password) return next();

  try {
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
    next();
  } catch (err) {
    next(err);
  }
});

// Compare password
userSchema.methods.comparePassword = async function (candidatePassword) {
  if (!this.password) return false;
  return bcrypt.compare(candidatePassword, this.password);
};

// Generate JWT Auth Token
userSchema.methods.generateAuthToken = function () {
  const payload = {
    id: this._id,
    name: this.name,
    email: this.email,
    phone: this.phone,
    role: this.role,
    isPrimaryAdmin: Boolean(this.isPrimaryAdmin),
    accountType: this.accountType || 'REGISTERED',
    isGuest: !!this.isGuest,
  };
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret && process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be configured in production');
  }
  return jwt.sign(payload, jwtSecret || 'nexus_gaming_lounge_secret_fallback', {
    algorithm: 'HS256',
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });
};

// Generate secure, time-limited password reset token (hashed in DB)
userSchema.methods.createPasswordResetToken = function () {
  const resetToken = crypto.randomBytes(32).toString('hex');
  this.passwordResetToken = crypto.createHash('sha256').update(resetToken).digest('hex');
  this.passwordResetExpires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour validity
  return resetToken;
};

// Return safe user object without password or sensitive OTP tokens
userSchema.methods.toSafeObject = function () {
  const obj = this.toObject();
  delete obj.password;
  delete obj.dateOfBirth;
  delete obj.conversionOtp;
  delete obj.passwordResetOtp;
  delete obj.passwordResetToken;
  delete obj.passwordResetExpires;
  return obj;
};

const User = mongoose.model('User', userSchema);
export default User;
