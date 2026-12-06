const mongoose = require('mongoose');

const oneDriveMappingSchema = new mongoose.Schema({
  sheetName: { type: String, required: true },
  memberColumn: { type: String, required: true },
  matchBy: { type: String, enum: ['email', 'phone', 'name'], required: true },
  amountColumn: { type: String, required: true },
  monthColumn: { type: String, required: true },
  noteColumn: { type: String, default: '' }
}, { _id: false });

const oneDriveSourceSchema = new mongoose.Schema({
  driveId: { type: String, required: true },
  itemId: { type: String, required: true },
  eTag: { type: String, default: '' },
  mapping: { type: oneDriveMappingSchema, required: true },
  syncedAt: { type: Date, default: Date.now }
}, { _id: false });

const contributionWorkbookSchema = new mongoose.Schema({
  _id: { type: String, default: 'current' },
  fileName: { type: String, required: true },
  data: { type: Buffer, required: true },
  months: { type: [String], default: [] },
  importedCount: { type: Number, min: 0, required: true, default: 0 },
  availableToMembers: { type: Boolean, default: true },
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true },
  uploadedAt: { type: Date, default: Date.now },
  oneDrive: { type: oneDriveSourceSchema, default: undefined }
}, { timestamps: true });

module.exports = mongoose.model('ContributionWorkbook', contributionWorkbookSchema);
