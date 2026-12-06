const mongoose = require('mongoose');

const systemSettingSchema = new mongoose.Schema({
  _id: { type: String, default: 'membership' },
  monthlyContribution: { type: Number, min: 0, max: 10000000, default: 150 },
  firstAdminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', default: null }
}, { timestamps: true });

module.exports = mongoose.model('SystemSetting', systemSettingSchema);
