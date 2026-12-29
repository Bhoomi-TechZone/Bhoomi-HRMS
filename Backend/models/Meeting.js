const mongoose = require('mongoose');

const meetingParticipantSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  id: {
    type: String,
    default: '',
  },
  name: {
    type: String,
    required: true,
    trim: true,
  },
  role: {
    type: String,
    default: '',
    trim: true,
  },
  branchName: {
    type: String,
    default: '',
    trim: true,
  },
  email: {
    type: String,
    default: '',
    trim: true,
    lowercase: true,
  },
  profileImage: {
    type: String,
    default: '',
  },
  status: {
    type: String,
    enum: ['invited', 'joined'],
    default: 'invited',
  },
  joinedAt: {
    type: String,
    default: '',
  },
  joinedAtDate: {
    type: Date,
    default: null,
  },
  isExternalGuest: {
    type: Boolean,
    default: false,
  },
}, { _id: false });

const meetingMessageSchema = new mongoose.Schema({
  sender: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  senderName: {
    type: String,
    required: true,
    trim: true,
  },
  text: {
    type: String,
    required: true,
    trim: true,
  },
  time: {
    type: String,
    default: '',
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
});

const meetingSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    trim: true,
  },
  type: {
    type: String,
    default: 'Team Sync',
    trim: true,
  },
  date: {
    type: String,
    required: true,
    trim: true,
  },
  startTime: {
    type: String,
    required: true,
    trim: true,
  },
  endTime: {
    type: String,
    required: true,
    trim: true,
  },
  mode: {
    type: String,
    enum: ['online'],
    default: 'online',
  },
  platform: {
    type: String,
    default: 'NexMeet',
  },
  meetingLink: {
    type: String,
    required: true,
    trim: true,
  },
  branchName: {
    type: String,
    default: '',
    trim: true,
  },
  host: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  hostName: {
    type: String,
    required: true,
    trim: true,
  },
  participants: [meetingParticipantSchema],
  agenda: {
    type: String,
    default: '',
    trim: true,
  },
  sendReminder: {
    type: Boolean,
    default: true,
  },
  isInstant: {
    type: Boolean,
    default: false,
  },
  reminderTiming: {
    type: String,
    enum: ['immediate', '15_mins_before'],
    default: '15_mins_before',
  },
  reminderDispatched: {
    type: Boolean,
    default: false,
  },
  reminderDispatchedAt: {
    type: Date,
    default: null,
  },
  startNotified: {
    type: Boolean,
    default: false,
  },
  startNotifiedAt: {
    type: Date,
    default: null,
  },
  status: {
    type: String,
    enum: ['upcoming', 'completed', 'cancelled'],
    default: 'upcoming',
  },
  linkExpired: {
    type: Boolean,
    default: false,
  },
  sessionStarted: {
    type: Boolean,
    default: false,
  },
  startedAt: {
    type: Date,
    default: null,
  },
  endedAt: {
    type: Date,
    default: null,
  },
  activeUsers: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  }],
  waitingUsers: [{
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, default: '' },
    role: { type: String, default: '' },
    email: { type: String, default: '' },
    profileImage: { type: String, default: '' },
    requestedAt: { type: Date, default: Date.now },
  }],
  admittedUsers: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  }],
  rejectedUsers: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  }],
  messages: [meetingMessageSchema],
}, {
  timestamps: true,
});

meetingSchema.index({ date: -1, startTime: -1 });
meetingSchema.index({ host: 1, date: -1 });
meetingSchema.index({ status: 1, date: 1, startTime: 1 });
meetingSchema.index({ 'participants.user': 1 });
meetingSchema.index({ 'participants.email': 1 });

module.exports = mongoose.model('Meeting', meetingSchema);
