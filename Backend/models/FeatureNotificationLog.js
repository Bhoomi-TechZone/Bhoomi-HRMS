const mongoose = require('mongoose');

/**
 * Tracks one-time feature update notification dispatches so scripts cannot
 * push duplicate notifications even after Notification TTL (30 days) or user clear-all.
 */
const featureNotificationLogSchema = new mongoose.Schema({
  featureKey: {
    type: String,
    required: true,
    unique: true,
    trim: true,
  },
  title: {
    type: String,
    required: true,
  },
  message: {
    type: String,
    required: true,
  },
  type: {
    type: String,
    default: 'General',
  },
  link: {
    type: String,
    default: '',
  },
  dispatchedUserIds: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  }],
  sentCount: {
    type: Number,
    default: 0,
  },
  executedAt: {
    type: Date,
    default: Date.now,
  },
}, {
  timestamps: true,
});

module.exports = mongoose.model('FeatureNotificationLog', featureNotificationLogSchema);
