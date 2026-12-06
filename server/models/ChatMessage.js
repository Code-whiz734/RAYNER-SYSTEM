const mongoose = require('mongoose');

const recipientKeySchema = new mongoose.Schema({
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true },
  wrappedKey: { type: String, required: true, maxlength: 256 }
}, { _id: false });

const chatMessageSchema = new mongoose.Schema({
  sender: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true },
  ciphertext: { type: String, required: true, maxlength: 12000 },
  nonce: { type: String, required: true, maxlength: 64 },
  signature: { type: String, required: true, maxlength: 128 },
  keyShares: { type: [recipientKeySchema], required: true, validate: (shares) => shares.length > 0 && shares.length <= 250 }
}, { timestamps: true });

chatMessageSchema.index({ 'keyShares.recipient': 1, createdAt: -1 });

module.exports = mongoose.model('ChatMessage', chatMessageSchema);
