const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  title: {
    type: String,
    required: true
  },
  message: {
    type: String,
    required: true
  },
  type: {
    type: String,
    enum: ['Task', 'Leave', 'Attendance', 'Announcement', 'Meeting', 'Project', 'General', 'Deal', 'Contact', 'Company', 'CRM', 'Client', 'Follow-up', 'Followup', 'Lead', 'Payment', 'Invoice', 'Proposal', 'Birthday'],
    default: 'General'
  },
  link: {
    type: String,
    default: ''
  },
  isRead: {
    type: Boolean,
    default: false
  },
  relatedId: {
    type: mongoose.Schema.Types.ObjectId,
    default: null,
    index: true
  },
  relatedModel: {
    type: String,
    default: ''
  },
  createdAt: {
    type: Date,
    default: Date.now,
    expires: 30 * 24 * 60 * 60 // Auto-delete after 30 days
  }
}, {
  timestamps: true
});

notificationSchema.index({ user: 1, type: 1, isRead: 1 });
notificationSchema.index({ relatedModel: 1, relatedId: 1, isRead: 1 });

module.exports = mongoose.model('Notification', notificationSchema);
