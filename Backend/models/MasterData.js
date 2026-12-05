const mongoose = require('mongoose');

const masterDataSchema = new mongoose.Schema({
  type: {
    type: String,
    required: true,
    enum: ['department', 'designation'],
    index: true
  },
  value: {
    type: String,
    required: true,
    trim: true
  },
  isActive: {
    type: Boolean,
    default: true
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }
}, {
  timestamps: true
});

// Compound unique index to prevent duplicate values per type
masterDataSchema.index({ type: 1, value: 1 }, { unique: true });

module.exports = mongoose.model('MasterData', masterDataSchema);
