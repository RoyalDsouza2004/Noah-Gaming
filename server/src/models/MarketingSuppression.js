import mongoose from 'mongoose';

const marketingSuppressionSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    suppressed: {
      type: Boolean,
      default: true,
      index: true,
    },
    source: {
      type: String,
      enum: ['ONE_CLICK_UNSUBSCRIBE', 'LINK_UNSUBSCRIBE', 'PROFILE_PREFERENCE', 'ADMIN'],
      default: 'LINK_UNSUBSCRIBE',
    },
    unsubscribedAt: {
      type: Date,
      default: Date.now,
    },
    resubscribedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

const MarketingSuppression = mongoose.model('MarketingSuppression', marketingSuppressionSchema);
export default MarketingSuppression;
