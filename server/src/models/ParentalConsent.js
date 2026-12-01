import mongoose from 'mongoose';
import crypto from 'crypto';

const parentalConsentSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },
    minorName: {
      type: String,
      required: true,
      trim: true,
    },
    minorEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    parentName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    parentEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    relationship: {
      type: String,
      enum: ['PARENT', 'LEGAL_GUARDIAN'],
      default: 'PARENT',
    },
    status: {
      type: String,
      enum: ['PENDING_PROVIDER', 'PENDING_VERIFICATION', 'VERIFIED', 'WITHDRAWN', 'REJECTED'],
      default: 'PENDING_PROVIDER',
      index: true,
    },
    verificationMethod: {
      type: String,
      enum: ['NONE', 'EXTERNAL_DPDP_PROVIDER', 'ADMIN_COMPLIANCE_VERIFIED'],
      default: 'NONE',
    },
    providerName: {
      type: String,
      default: 'NOT_CONFIGURED',
    },
    consentTokenHash: {
      type: String,
      default: null,
      select: false,
      index: true,
    },
    consentTokenExpiresAt: {
      type: Date,
      default: null,
    },
    guardianAcknowledgedAt: {
      type: Date,
      default: null,
    },
    verifiedAt: {
      type: Date,
      default: null,
    },
    withdrawnAt: {
      type: Date,
      default: null,
    },
    auditTrail: [
      {
        action: { type: String, required: true },
        actorRole: { type: String, default: 'system' },
        timestamp: { type: Date, default: Date.now },
        note: { type: String, default: '' },
      },
    ],
  },
  { timestamps: true }
);

parentalConsentSchema.statics.generateConsentToken = function () {
  return crypto.randomBytes(32).toString('hex');
};

parentalConsentSchema.statics.hashConsentToken = function (rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
};

const ParentalConsent = mongoose.model('ParentalConsent', parentalConsentSchema);
export default ParentalConsent;
