const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { createHash, randomBytes, randomInt, randomUUID } = require('node:crypto');
const { rateLimit } = require('express-rate-limit');
const Member = require('../models/Member');
const { requireAuth } = require('../middleware/auth');
const { promoteFirstMemberIfNeeded } = require('../services/firstAdmin');
const { isPasswordResetEmailConfigured, sendPasswordResetEmail } = require('../services/email');
const { normalizePhone, normalizeProfilePicture, validEmail } = require('../services/profileValidation');

const router = express.Router();
const authLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false });
const challengeLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 40, standardHeaders: 'draft-7', legacyHeaders: false });
const passwordResetRequestLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false });
const passwordResetLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false });
const humanChallenges = new Map();

function setSession(res, member) {
  const token = jwt.sign({ sub: member.id, sessionVersion: member.sessionVersion ?? 0 }, process.env.JWT_SECRET, { expiresIn: '7d' });
  const isProduction = process.env.NODE_ENV === 'production';
  res.cookie('membership_session', token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? 'none' : 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000
  });
}

function publicMember(member) {
  return {
    id: member.id,
    name: member.name,
    email: member.email,
    phone: member.phone || '',
    profilePicture: member.profilePicture || null,
    role: member.role,
    balance: member.balance
  };
}

async function verifyHuman(req) {
  if (process.env.TURNSTILE_SECRET_KEY) {
    if (!req.body.turnstileToken) return false;
    const body = new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY, response: req.body.turnstileToken });
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
    const result = await response.json();
    return response.ok && result.success === true;
  }
  if (process.env.NODE_ENV === 'production') return false;
  const challenge = humanChallenges.get(req.body.humanChallengeId);
  humanChallenges.delete(req.body.humanChallengeId);
  return Boolean(challenge && challenge.expiresAt > Date.now() && Number(req.body.humanAnswer) === challenge.answer);
}

router.get('/human-challenge', challengeLimit, (req, res) => {
  if (process.env.TURNSTILE_SECRET_KEY || process.env.NODE_ENV === 'production') {
    return res.status(503).json({ message: 'Human verification is unavailable. Please try again later.' });
  }
  for (const [id, challenge] of humanChallenges) {
    if (challenge.expiresAt <= Date.now()) humanChallenges.delete(id);
  }
  if (humanChallenges.size >= 2000) humanChallenges.delete(humanChallenges.keys().next().value);
  const left = randomInt(2, 10);
  const right = randomInt(2, 10);
  const id = randomUUID();
  humanChallenges.set(id, { answer: left + right, expiresAt: Date.now() + 5 * 60 * 1000 });
  res.json({ id, question: `What is ${left} + ${right}?` });
});

router.post('/register', authLimit, async (req, res, next) => {
  try {
    const { name, email, password } = req.body;
    const phone = normalizePhone(req.body.phone);
    const profilePicture = normalizeProfilePicture(req.body.profilePicture);
    if (!name?.trim() || !validEmail(email) || !phone || typeof password !== 'string') {
      return res.status(400).json({ message: 'Name, valid email, phone number, and password are required.' });
    }
    if (profilePicture === undefined) return res.status(400).json({ message: 'Profile photo must be JPEG, PNG, or WebP under 1 MB.' });
    if (password.length < 8) return res.status(400).json({ message: 'Choose a password with at least 8 characters.' });
    if (!await verifyHuman(req)) return res.status(400).json({ message: 'Complete the human verification and try again.' });
    const normalizedEmail = email.toLowerCase().trim();
    const existing = await Member.exists({ email: normalizedEmail });
    if (existing) return res.status(409).json({ message: 'An account with that email already exists.' });
    const hash = await bcrypt.hash(password, 12);
    const member = await Member.create({ name: name.trim(), email: normalizedEmail, phone, profilePicture, password: hash, role: 'member' });
    const firstAdminId = await promoteFirstMemberIfNeeded();
    if (firstAdminId === member.id) member.role = 'admin';
    setSession(res, member);
    res.status(201).json({ member: publicMember(member) });
  } catch (error) { next(error); }
});

router.post('/login', authLimit, async (req, res, next) => {
  try {
    const email = req.body.email?.toLowerCase().trim();
    const member = await Member.findOne({ email }).select('+password +profilePicture');
    const valid = member && member.active !== false && await bcrypt.compare(req.body.password || '', member.password);
    if (!valid) return res.status(401).json({ message: 'Email or password is incorrect.' });
    setSession(res, member);
    res.json({ member: publicMember(member) });
  } catch (error) { next(error); }
});

router.post('/forgot-password', passwordResetRequestLimit, async (req, res, next) => {
  try {
    if (!isPasswordResetEmailConfigured()) {
      return res.status(503).json({ message: 'Password reset email is not configured. Please contact your administrator.' });
    }
    const email = typeof req.body.email === 'string' ? req.body.email.toLowerCase().trim() : '';
    const genericMessage = 'If an account exists for that email, a password reset link will be sent.';
    if (!validEmail(email)) return res.json({ message: genericMessage });

    const member = await Member.findOne({ email });
    if (!member) return res.json({ message: genericMessage });

    const token = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    member.passwordResetTokenHash = tokenHash;
    member.passwordResetExpires = new Date(Date.now() + 15 * 60 * 1000);
    await member.save();

    const resetOrigin = (process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(',')[0].trim();
    const resetUrl = new URL('/', resetOrigin);
    resetUrl.hash = `reset-password=${token}`;
    try {
      await sendPasswordResetEmail(member.email, resetUrl.toString());
    } catch (error) {
      console.error('Password reset email delivery failed:', error);
      await Member.updateOne(
        { _id: member.id, passwordResetTokenHash: tokenHash },
        { $unset: { passwordResetTokenHash: 1, passwordResetExpires: 1 } }
      );
      return res.status(503).json({ message: 'We could not send a password reset email. Please try again later.' });
    }
    res.json({ message: genericMessage });
  } catch (error) { next(error); }
});

router.post('/reset-password', passwordResetLimit, async (req, res, next) => {
  try {
    const { token, password } = req.body;
    if (typeof token !== 'string' || !/^[a-f\d]{64}$/i.test(token) ||
      typeof password !== 'string' || password.length < 8 || password.length > 128) {
      return res.status(400).json({ message: 'Enter a valid reset link and a password between 8 and 128 characters.' });
    }
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const passwordHash = await bcrypt.hash(password, 12);
    const member = await Member.findOneAndUpdate(
      { passwordResetTokenHash: tokenHash, passwordResetExpires: { $gt: new Date() } },
      {
        $set: { password: passwordHash },
        $inc: { sessionVersion: 1 },
        $unset: { passwordResetTokenHash: 1, passwordResetExpires: 1 }
      },
      { new: true }
    );
    if (!member) return res.status(400).json({ message: 'This reset link is invalid or has expired. Request a new one.' });
    res.json({ message: 'Password reset successfully. Please sign in with your new password.' });
  } catch (error) { next(error); }
});

router.post('/logout', (req, res) => {
  const isProduction = process.env.NODE_ENV === 'production';
  res.clearCookie('membership_session', {
    httpOnly: true,
    sameSite: isProduction ? 'none' : 'lax',
    secure: isProduction
  });
  res.status(204).end();
});

router.get('/me', requireAuth, async (req, res) => {
  const member = await Member.findById(req.member.id).select('+profilePicture');
  res.json({ member: publicMember(member) });
});

router.patch('/profile', requireAuth, async (req, res, next) => {
  try {
    const { name, email } = req.body;
    const phone = normalizePhone(req.body.phone);
    const profilePicture = normalizeProfilePicture(req.body.profilePicture);
    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 80 || !validEmail(email) || !phone) {
      return res.status(400).json({ message: 'Enter a name, valid email address, and phone number.' });
    }
    if (profilePicture === undefined) return res.status(400).json({ message: 'Profile photo must be JPEG, PNG, or WebP under 1 MB.' });
    const normalizedEmail = email.toLowerCase().trim();
    const duplicate = await Member.exists({ email: normalizedEmail, _id: { $ne: req.member.id } });
    if (duplicate) return res.status(409).json({ message: 'That email address is already in use.' });
    const member = await Member.findById(req.member.id).select('+profilePicture');
    if (!member) return res.status(404).json({ message: 'Member account not found.' });
    member.name = name.trim();
    member.email = normalizedEmail;
    member.phone = phone;
    if (Object.hasOwn(req.body, 'profilePicture')) member.profilePicture = profilePicture;
    await member.save();
    res.json({ member: publicMember(member) });
  } catch (error) { next(error); }
});

router.patch('/password', requireAuth, authLimit, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 128) {
      return res.status(400).json({ message: 'Enter your current password and a new password with at least 8 characters.' });
    }
    const member = await Member.findById(req.member.id).select('+password');
    if (!member || !await bcrypt.compare(currentPassword, member.password)) {
      return res.status(401).json({ message: 'Current password is incorrect.' });
    }
    if (currentPassword === newPassword) return res.status(400).json({ message: 'Choose a different new password.' });
    member.password = await bcrypt.hash(newPassword, 12);
    member.passwordResetTokenHash = null;
    member.passwordResetExpires = null;
    await member.save();
    res.status(204).end();
  } catch (error) { next(error); }
});

module.exports = router;
