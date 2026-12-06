const mongoose = require('mongoose');

const repaymentSchema = new mongoose.Schema({
  amount: { type: Number, min: 0.01, required: true },
  month: { type: String, match: /^\d{4}-(0[1-9]|1[0-2])$/, default: null },
  principalReturned: { type: Number, min: 0, default: null },
  profitReturned: { type: Number, min: 0, default: null },
  note: { type: String, trim: true, maxlength: 180, default: '' },
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true },
  paidAt: { type: Date, default: Date.now },
  createdAt: { type: Date, default: Date.now }
}, { _id: true });

const loanSchema = new mongoose.Schema({
  member: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true },
  principal: { type: Number, min: 0.01, max: 1000000000, required: true },
  profit: { type: Number, min: 0, max: 1000000000, required: true, default: 0 },
  issuedAt: { type: Date, required: true, default: Date.now },
  dueAt: { type: Date, default: null },
  amountReturned: { type: Number, min: 0, default: 0 },
  remainingAmount: { type: Number, min: 0, required: true },
  purpose: { type: String, trim: true, maxlength: 180, default: '' },
  repayments: {
    type: [repaymentSchema],
    default: [],
    validate: (repayments) => repayments.length <= 200
  }
}, { timestamps: true, optimisticConcurrency: true });

loanSchema.index({ member: 1, createdAt: -1 });

module.exports = mongoose.model('Loan', loanSchema);
