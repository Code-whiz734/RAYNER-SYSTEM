const Member = require('../models/Member');
const SystemSetting = require('../models/SystemSetting');

async function claimFirstAdmin(memberId) {
  try {
    const settings = await SystemSetting.findOneAndUpdate(
      { _id: 'membership', firstAdminId: null },
      { $set: { firstAdminId: memberId } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    return settings?.firstAdminId?.equals(memberId) || false;
  } catch (error) {
    if (error.code !== 11000) throw error;
    const settings = await SystemSetting.findById('membership');
    return settings?.firstAdminId?.equals(memberId) || false;
  }
}

async function promoteFirstMemberIfNeeded() {
  const currentAdmin = await Member.findOne({ role: 'admin' }).sort({ createdAt: 1, _id: 1 });
  if (currentAdmin) {
    await claimFirstAdmin(currentAdmin._id);
    return currentAdmin.id;
  }

  const firstMember = await Member.findOne({ role: 'member' }).sort({ createdAt: 1, _id: 1 });
  if (!firstMember || !await claimFirstAdmin(firstMember._id)) return null;

  const promoted = await Member.findOneAndUpdate(
    { _id: firstMember._id, role: 'member' },
    { $set: { role: 'admin' } },
    { new: true }
  );
  return promoted?.id || null;
}

module.exports = { promoteFirstMemberIfNeeded };
