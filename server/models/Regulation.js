const mongoose = require('mongoose');

const regulationSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 100 },
  body: { type: String, required: true, trim: true, maxlength: 3000 },
  category: { type: String, enum: ['General', 'Membership', 'Contributions', 'Loans', 'Conduct'], default: 'General' },
  published: { type: Boolean, default: true },
  publishedAt: { type: Date, default: Date.now },
  author: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true }
}, { timestamps: true });

regulationSchema.index({ published: 1, category: 1, updatedAt: -1 });

module.exports = mongoose.model('Regulation', regulationSchema);
