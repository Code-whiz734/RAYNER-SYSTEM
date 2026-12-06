const mongoose = require('mongoose');

const ledgerEntrySchema = new mongoose.Schema({
  amount: { type: Number, required: true },
  note: { type: String, trim: true, maxlength: 180, default: 'Balance adjustment' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true },
  createdAt: { type: Date, default: Date.now }
}, { _id: true });

const memberSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
  phone: { type: String, default: '', trim: true, match: /^$|^\+[1-9]\d{7,14}$/ },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  profilePicture: { type: String, default: null, maxlength: 1500000, select: false },
  password: { type: String, required: true, select: false },
  passwordResetTokenHash: { type: String, default: null, select: false },
  passwordResetExpires: { type: Date, default: null, select: false },
  sessionVersion: { type: Number, default: 0 },
  role: { type: String, enum: ['member', 'admin'], default: 'member' },
  active: { type: Boolean, default: true },
  balance: { type: Number, min: 0, default: 0 },
  ledger: { type: [ledgerEntrySchema], default: [] },
  chatPublicKey: { type: String, default: null, select: false },
  chatSignPublicKey: { type: String, default: null, select: false },
  chatVault: { type: mongoose.Schema.Types.Mixed, default: null, select: false }
}, { timestamps: true });

module.exports = mongoose.model('Member', memberSchema);
