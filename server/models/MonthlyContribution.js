const mongoose = require('mongoose');

const monthlyContributionSchema = new mongoose.Schema({
  member: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true },
  month: { type: String, required: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ },
  amount: { type: Number, min: 0, max: 10000000, required: true, default: 0 },
  note: { type: String, trim: true, maxlength: 180, default: '' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true },
  recordedAt: { type: Date, default: Date.now }
}, { timestamps: true });

monthlyContributionSchema.index({ member: 1, month: 1 }, { unique: true });

module.exports = mongoose.model('MonthlyContribution', monthlyContributionSchema);
