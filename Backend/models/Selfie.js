const mongoose = require('mongoose');

const selfieSchema = new mongoose.Schema({
  attendance: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Attendance',
    required: false
  },
  employee: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  image: {
    type: String,
    required: false,
    default: ''
  },
  imageR2Key: {
    type: String, // R2 storage key for check-in selfie
    required: false
  },
  checkOutImage: {
    type: String,
    required: false
  },
  checkOutImageR2Key: {
    type: String, // R2 storage key for check-out selfie
    required: false
  },
  checkOutTime: {
    type: Date,
    required: false
  },
  createdAt: {
    type: Date,
    default: Date.now,
    expires: 86400 // Automatically delete document after 24 hours (86400 seconds)
  }
});

module.exports = mongoose.model('Selfie', selfieSchema);
