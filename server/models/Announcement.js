const mongoose = require('mongoose');

const announcementSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 100 },
  body: { type: String, required: true, trim: true, maxlength: 1200 },
  category: { type: String, enum: ['General', 'Finance', 'Events'], default: 'General' },
  published: { type: Boolean, default: true },
  important: { type: Boolean, default: false },
  publishedAt: { type: Date, default: Date.now },
  author: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true }
}, { timestamps: true });

module.exports = mongoose.model('Announcement', announcementSchema);
