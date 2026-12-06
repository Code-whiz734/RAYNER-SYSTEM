const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const cookieParser = require('cookie-parser');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const test = require('node:test');
const Member = require('../models/Member');
const MonthlyContribution = require('../models/MonthlyContribution');

test('member administration protects roles, inactive sessions, and financial history', async (t) => {
  const secret = 'member-management-test-secret';
  const database = `rayner_member_management_test_${Date.now()}_${process.pid}`;
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${database}`);
  let server;
  t.after(async () => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  const admin = await Member.create({
    name: 'Member Admin',
    email: 'admin@members.test',
    password: await bcrypt.hash('admin-password', 4),
    role: 'admin'
  });
  const member = await Member.create({
    name: 'Original Name',
    email: 'member@members.test',
    phone: '+254712345678',
    password: await bcrypt.hash('member-password', 4)
  });
  const historyMember = await Member.create({
    name: 'History Member',
    email: 'history@members.test',
    phone: '+254712345679',
    password: await bcrypt.hash('history-password', 4)
  });
  const emptyMember = await Member.create({
    name: 'Empty Member',
    email: 'empty@members.test',
    phone: '+254712345680',
    password: await bcrypt.hash('empty-password', 4)
  });
  await MonthlyContribution.create({
    member: historyMember.id,
    month: '2026-01',
    amount: 25,
    updatedBy: admin.id
  });

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/members', require('../routes/members'));
  app.use('/api/auth', require('../routes/auth'));
  app.use((error, req, res, next) => {
    res.status(500).json({ message: error.message });
  });
  server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;
  const cookie = (id, sessionVersion = 0) => `membership_session=${jwt.sign({ sub: id, sessionVersion }, secret)}`;
  const send = (path, method, token, body) => fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Cookie: cookie(token.id, token.sessionVersion),
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });

  const lastAdminResponse = await send(`/members/${admin.id}`, 'PATCH', { id: admin.id }, { role: 'member' });
  assert.equal(lastAdminResponse.status, 400);

  const memberDirectoryResponse = await send('/members', 'GET', { id: member.id });
  assert.equal(memberDirectoryResponse.status, 200);
  const memberDirectory = await memberDirectoryResponse.json();
  assert.ok(memberDirectory.members.every((entry) => !entry.email && typeof entry.balance === 'undefined'));

  const profileResponse = await send(`/members/${member.id}`, 'PATCH', { id: admin.id }, {
    name: 'Updated Member',
    email: 'updated@members.test',
    phone: '+254712345678'
  });
  assert.equal(profileResponse.status, 200);
  assert.equal((await profileResponse.json()).member.name, 'Updated Member');

  const promotionResponse = await send(`/members/${member.id}`, 'PATCH', { id: admin.id }, { role: 'admin' });
  assert.equal(promotionResponse.status, 200);
  assert.equal((await promotionResponse.json()).member.role, 'admin');
  const staleSessionResponse = await send('/members', 'GET', { id: member.id });
  assert.equal(staleSessionResponse.status, 401);

  const deactivationResponse = await send(`/members/${member.id}`, 'PATCH', { id: admin.id }, { active: false });
  assert.equal(deactivationResponse.status, 200);
  assert.equal((await deactivationResponse.json()).member.active, false);
  const inactiveLoginResponse = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'updated@members.test', password: 'member-password' })
  });
  assert.equal(inactiveLoginResponse.status, 401);

  const blockedDeleteResponse = await send(`/members/${historyMember.id}`, 'DELETE', { id: admin.id });
  assert.equal(blockedDeleteResponse.status, 409);
  assert.ok(await Member.findById(historyMember.id));
  assert.ok(await MonthlyContribution.findOne({ member: historyMember.id }));

  const deleteResponse = await send(`/members/${emptyMember.id}`, 'DELETE', { id: admin.id });
  assert.equal(deleteResponse.status, 204);
  assert.equal(await Member.findById(emptyMember.id), null);
});
