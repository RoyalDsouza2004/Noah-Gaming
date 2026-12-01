import mongoose from 'mongoose';

const consentRecordSchema = new mongoose.Schema(
  {
    consentType: {
      type: String,
      enum: ['ANALYTICS_PRIVACY', 'MARKETING_EMAIL', 'PARENTAL_CONSENT'],
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    visitorKeyHash: {
      type: String,
      default: null,
      index: true,
    },
    essential: {
      type: Boolean,
      default: true,
    },
    analyticsConsent: {
      type: Boolean,
      default: false,
    },
    sessionReplayConsent: {
      type: Boolean,
      default: false,
    },
    marketingConsent: {
      type: Boolean,
      default: false,
    },
    action: {
      type: String,
      enum: ['GRANTED', 'DECLINED', 'WITHDRAWN', 'UPDATED'],
      required: true,
    },
    policyVersion: {
      type: String,
      default: '2026-12-01',
    },
    source: {
      type: String,
      default: 'WEB_UI',
    },
  },
  { timestamps: true }
);

const ConsentRecord = mongoose.model('ConsentRecord', consentRecordSchema);
export default ConsentRecord;
