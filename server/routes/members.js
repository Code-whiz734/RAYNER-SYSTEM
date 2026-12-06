const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const Member = require('../models/Member');
const MonthlyContribution = require('../models/MonthlyContribution');
const Loan = require('../models/Loan');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { normalizePhone, normalizeProfilePicture, validEmail } = require('../services/profileValidation');

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res, next) => {
  try {
    const canSeeBalances = req.member.role === 'admin' || process.env.GROUP_BALANCE_VISIBILITY === 'true';
    const fields = req.member.role === 'admin'
      ? 'name email phone balance createdAt role active profilePicture'
      : canSeeBalances ? 'name balance createdAt role active profilePicture' : 'name createdAt role active profilePicture';
    const filter = req.member.role === 'admin' ? {} : { role: 'member', active: { $ne: false } };
    const members = await Member.find(filter).select(fields).sort({ name: 1 });
    res.json({ members });
  } catch (error) { next(error); }
});

router.post('/import', requireAdmin, async (req, res, next) => {
  try {
    const { members } = req.body;
    if (!Array.isArray(members) || members.length < 1 || members.length > 200) {
      return res.status(400).json({ message: 'Import between 1 and 200 members at a time.' });
    }

    const normalized = members.map((member, index) => ({
      row: index + 2,
      name: typeof member.name === 'string' ? member.name.trim() : '',
      email: typeof member.email === 'string' ? member.email.trim().toLowerCase() : '',
      phone: normalizePhone(member.phone),
      password: typeof member.password === 'string' ? member.password : '',
      openingBalance: member.openingBalance === '' || member.openingBalance == null ? 0 : Number(member.openingBalance)
    }));
    const issues = [];
    const seenEmails = new Set();
    for (const member of normalized) {
      if (member.name.length < 2 || member.name.length > 80) issues.push(`Row ${member.row}: name must be 2 to 80 characters.`);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(member.email)) issues.push(`Row ${member.row}: enter a valid email address.`);
      if (!member.phone) issues.push(`Row ${member.row}: enter a phone number such as +254712345678.`);
      if (member.password.length < 8) issues.push(`Row ${member.row}: temporary password must be at least 8 characters.`);
      if (!Number.isFinite(member.openingBalance) || member.openingBalance < 0 || member.openingBalance > 1000000000) {
        issues.push(`Row ${member.row}: opening balance must be from KSh 0 to KSh 1,000,000,000.`);
      }
      if (seenEmails.has(member.email)) issues.push(`Row ${member.row}: email appears more than once in this file.`);
      seenEmails.add(member.email);
    }

    const existing = await Member.find({ email: { $in: normalized.map((member) => member.email) } }).select('email');
    if (existing.length) issues.push(`Already registered: ${existing.map((member) => member.email).join(', ')}.`);
    if (issues.length) return res.status(400).json({ message: 'No members were imported. Fix these spreadsheet issues and try again.', issues: issues.slice(0, 25) });

    const bcrypt = require('bcryptjs');
    const records = [];
    for (const member of normalized) {
      const password = await bcrypt.hash(member.password, 12);
      const openingBalance = Math.round(member.openingBalance * 100) / 100;
      records.push({
        name: member.name,
        email: member.email,
        phone: member.phone,
        password,
        role: 'member',
        balance: openingBalance,
        ledger: openingBalance ? [{ amount: openingBalance, note: 'Opening balance', updatedBy: req.member.id }] : []
      });
    }
    const created = await Member.insertMany(records, { ordered: true });
    res.status(201).json({ imported: created.length, members: created.map((member) => ({ id: member.id, name: member.name, email: member.email })) });
  } catch (error) { next(error); }
});

router.post('/', requireAdmin, async (req, res, next) => {
  try {
    const { name, email, password, openingBalance = 0 } = req.body;
    const phone = normalizePhone(req.body.phone);
    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 80 || !validEmail(email) || !password || !phone) return res.status(400).json({ message: 'Name, valid phone number, email and password are required.' });
    if (password.length < 8) return res.status(400).json({ message: 'Password must be at least 8 characters.' });
    const balance = Number(openingBalance);
    if (!Number.isFinite(balance) || balance < 0) return res.status(400).json({ message: 'Opening balance must be zero or more.' });
    const hash = await bcrypt.hash(password, 12);
    const profilePicture = normalizeProfilePicture(req.body.profilePicture);
    if (profilePicture === undefined) return res.status(400).json({ message: 'Profile photo must be JPEG, PNG, or WebP under 1 MB.' });
    const member = await Member.create({ name: name.trim(), email: email.toLowerCase().trim(), phone, profilePicture, password: hash, balance, ledger: balance ? [{ amount: balance, note: 'Opening balance', updatedBy: req.member.id }] : [] });
    res.status(201).json({ member: { id: member.id, name: member.name, email: member.email, phone: member.phone, role: member.role, balance: member.balance } });
  } catch (error) { next(error); }
});

router.patch('/:id', requireAdmin, async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Member not found.' });
    const member = await Member.findById(req.params.id).select('+profilePicture');
    if (!member) return res.status(404).json({ message: 'Member not found.' });

    const name = typeof req.body.name === 'string' ? req.body.name.trim() : member.name;
    const email = typeof req.body.email === 'string' ? req.body.email.toLowerCase().trim() : member.email;
    const phone = req.body.phone === undefined ? member.phone : normalizePhone(req.body.phone);
    if ((Object.hasOwn(req.body, 'name') && (name.length < 2 || name.length > 80)) ||
      (Object.hasOwn(req.body, 'email') && !validEmail(email)) ||
      (Object.hasOwn(req.body, 'phone') && !phone)) {
      return res.status(400).json({ message: 'Enter a name, valid email address, and phone number.' });
    }
    if (email !== member.email && await Member.exists({ email, _id: { $ne: member.id } })) {
      return res.status(409).json({ message: 'That email address is already in use.' });
    }

    let profilePicture = member.profilePicture;
    if (Object.hasOwn(req.body, 'profilePicture')) {
      profilePicture = normalizeProfilePicture(req.body.profilePicture);
      if (profilePicture === undefined) return res.status(400).json({ message: 'Profile photo must be JPEG, PNG, or WebP under 1 MB.' });
    }

    const role = req.body.role === undefined ? member.role : req.body.role;
    const active = req.body.active === undefined ? member.active !== false : req.body.active;
    if (!['member', 'admin'].includes(role) || typeof active !== 'boolean') {
      return res.status(400).json({ message: 'Choose a valid account role and status.' });
    }
    if (member.id === req.member.id && (role !== member.role || !active)) {
      return res.status(400).json({ message: 'You cannot change your own administrator access or deactivate your own account.' });
    }
    if (member.role === 'admin' && role !== 'admin' && await Member.countDocuments({ role: 'admin' }) <= 1) {
      return res.status(400).json({ message: 'The last administrator cannot be demoted.' });
    }
    if (member.role === 'admin' && member.active !== false && !active &&
      await Member.countDocuments({ role: 'admin', active: { $ne: false } }) <= 1) {
      return res.status(400).json({ message: 'The last active administrator cannot be deactivated.' });
    }

    const accessChanged = role !== member.role || active !== (member.active !== false);
    member.name = name;
    member.email = email;
    member.phone = phone;
    member.profilePicture = profilePicture;
    member.role = role;
    member.active = active;
    if (accessChanged) member.sessionVersion = (member.sessionVersion || 0) + 1;
    await member.save();
    res.json({
      member: {
        id: member.id,
        name: member.name,
        email: member.email,
        phone: member.phone,
        profilePicture: member.profilePicture || null,
        role: member.role,
        active: member.active,
        balance: member.balance
      }
    });
  } catch (error) { next(error); }
});

router.patch('/:id/balance', requireAdmin, async (req, res, next) => {
  try {
    const rawAmount = Number(req.body.amount);
    const amount = Math.round(rawAmount * 100) / 100;
    const note = req.body.note?.trim() || 'Balance adjustment';
    if (!Number.isFinite(rawAmount) || amount === 0) return res.status(400).json({ message: 'Enter a non-zero adjustment amount.' });
    if (note.length > 180) return res.status(400).json({ message: 'Note must be 180 characters or fewer.' });
    const member = await Member.findOne({ _id: req.params.id, role: 'member' });
    if (!member) return res.status(404).json({ message: 'Member not found.' });
    const updatedBalance = Math.round((member.balance + amount) * 100) / 100;
    if (updatedBalance < 0) return res.status(400).json({ message: 'An adjustment cannot make the balance negative.' });
    member.balance = updatedBalance;
    member.ledger.unshift({ amount, note, updatedBy: req.member.id });
    member.ledger = member.ledger.slice(0, 100);
    await member.save();
    res.json({ member: { id: member.id, name: member.name, email: member.email, balance: member.balance } });
  } catch (error) { next(error); }
});

router.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Member not found.' });
    const member = await Member.findOne({ _id: req.params.id, role: 'member' });
    if (!member) return res.status(404).json({ message: 'Member not found.' });
    const [hasContributions, hasLoans] = await Promise.all([
      MonthlyContribution.exists({ member: member.id }),
      Loan.exists({ member: member.id })
    ]);
    if (hasContributions || hasLoans || member.balance !== 0 || member.ledger.length) {
      return res.status(409).json({ message: 'This member has financial history. Deactivate the account to preserve its records.' });
    }
    await Member.deleteOne({ _id: member.id, role: 'member' });
    res.status(204).end();
  } catch (error) { next(error); }
});

router.get('/:id/ledger', requireAuth, async (req, res, next) => {
  try {
    if (req.member.role !== 'admin' && req.member.id !== req.params.id) {
      return res.status(403).json({ message: 'You can only view your own financial details.' });
    }
    const member = await Member.findById(req.params.id).select('name balance ledger').populate('ledger.updatedBy', 'name');
    if (!member) return res.status(404).json({ message: 'Member not found.' });
    res.json({ member: { id: member.id, name: member.name, balance: member.balance }, ledger: member.ledger });
  } catch (error) { next(error); }
});

module.exports = router;
