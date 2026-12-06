const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const cookieParser = require('cookie-parser');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const test = require('node:test');
const Member = require('../models/Member');
const emailService = require('../services/email');

const originalIsConfigured = emailService.isPasswordResetEmailConfigured;
const originalSendEmail = emailService.sendPasswordResetEmail;
const sentEmails = [];
emailService.isPasswordResetEmailConfigured = () => true;
emailService.sendPasswordResetEmail = async (email, resetUrl) => sentEmails.push({ email, resetUrl });
const authRouter = require('../routes/auth');

test('password reset emails use expiring single-use tokens and invalidate old sessions', async (t) => {
  const secret = 'password-reset-test-secret';
  const database = `rayner_password_reset_test_${Date.now()}_${process.pid}`;
  const previousSecret = process.env.JWT_SECRET;
  const previousOrigin = process.env.CLIENT_ORIGIN;
  process.env.JWT_SECRET = secret;
  process.env.CLIENT_ORIGIN = 'http://127.0.0.1:5173';
  sentEmails.length = 0;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${database}`);
  let server;
  t.after(async () => {
    emailService.isPasswordResetEmailConfigured = originalIsConfigured;
    emailService.sendPasswordResetEmail = originalSendEmail;
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
    if (previousOrigin === undefined) delete process.env.CLIENT_ORIGIN;
    else process.env.CLIENT_ORIGIN = previousOrigin;
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  const member = await Member.create({
    name: 'Reset Test Member',
    email: 'reset@example.test',
    password: await bcrypt.hash('old-password', 4)
  });
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/auth', authRouter);
  app.use((error, req, res, next) => {
    res.status(500).json({ message: error.message });
  });
  server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const url = `http://127.0.0.1:${server.address().port}/api/auth`;

  const loginResponse = await fetch(`${url}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: member.email, password: 'old-password' })
  });
  assert.equal(loginResponse.status, 200);
  const sessionCookie = loginResponse.headers.get('set-cookie').split(';')[0];

  const missingAccountResponse = await fetch(`${url}/forgot-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'missing@example.test' })
  });
  const missingAccountMessage = await missingAccountResponse.json();
  const forgotResponse = await fetch(`${url}/forgot-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: member.email })
  });
  assert.equal(forgotResponse.status, 200);
  assert.deepEqual(await forgotResponse.json(), missingAccountMessage);
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].email, member.email);

  const resetUrl = new URL(sentEmails[0].resetUrl);
  assert.equal(resetUrl.origin, 'http://127.0.0.1:5173');
  const token = new URLSearchParams(resetUrl.hash.slice(1)).get('reset-password');
  assert.match(token, /^[a-f\d]{64}$/);
  let storedMember = await Member.findById(member.id).select('+passwordResetTokenHash +passwordResetExpires');
  assert.notEqual(storedMember.passwordResetTokenHash, token);
  assert.ok(storedMember.passwordResetExpires > new Date());

  const resetResponse = await fetch(`${url}/reset-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, password: 'new-password' })
  });
  assert.equal(resetResponse.status, 200);
  storedMember = await Member.findById(member.id).select('+password +passwordResetTokenHash +passwordResetExpires');
  assert.ok(await bcrypt.compare('new-password', storedMember.password));
  assert.equal(storedMember.passwordResetTokenHash, null);
  assert.equal(storedMember.passwordResetExpires, null);
  assert.equal(storedMember.sessionVersion, 1);

  const reusedTokenResponse = await fetch(`${url}/reset-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, password: 'another-password' })
  });
  assert.equal(reusedTokenResponse.status, 400);

  const oldSessionResponse = await fetch(`${url}/me`, { headers: { Cookie: sessionCookie } });
  assert.equal(oldSessionResponse.status, 401);

  await fetch(`${url}/forgot-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: member.email })
  });
  const expiredToken = new URLSearchParams(new URL(sentEmails[1].resetUrl).hash.slice(1)).get('reset-password');
  await Member.updateOne({ _id: member.id }, { $set: { passwordResetExpires: new Date(Date.now() - 1000) } });
  const expiredTokenResponse = await fetch(`${url}/reset-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: expiredToken, password: 'another-password' })
  });
  assert.equal(expiredTokenResponse.status, 400);
});
