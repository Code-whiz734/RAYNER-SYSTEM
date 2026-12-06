const assert = require('node:assert/strict');
const cookieParser = require('cookie-parser');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const test = require('node:test');
const Announcement = require('../models/Announcement');
const Member = require('../models/Member');
const Regulation = require('../models/Regulation');

test('announcements and regulations support admin publishing while hiding drafts from members', async (t) => {
  const secret = 'content-management-test-secret';
  const database = `rayner_content_management_test_${Date.now()}_${process.pid}`;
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
    name: 'Content Administrator',
    email: 'content-admin@example.test',
    password: 'not-a-real-password',
    role: 'admin'
  });
  const member = await Member.create({
    name: 'Content Member',
    email: 'content-member@example.test',
    password: 'not-a-real-password'
  });
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/announcements', require('../routes/announcements'));
  app.use('/api/regulations', require('../routes/regulations'));
  app.use('/api/dashboard', require('../routes/dashboard'));
  app.use((error, req, res, next) => res.status(500).json({ message: error.message }));
  server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });

  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;
  const token = (id) => jwt.sign({ sub: id }, secret);
  const request = (path, method, id, body) => fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Cookie: `membership_session=${token(id)}`,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });

  const draftResponse = await request('/announcements', 'POST', admin.id, {
    title: 'Meeting time update',
    body: 'The meeting time is being confirmed.',
    category: 'Events',
    published: false
  });
  assert.equal(draftResponse.status, 201);
  const draft = (await draftResponse.json()).announcement;
  assert.equal(draft.published, false);
  const memberAnnouncements = await request('/announcements', 'GET', member.id);
  assert.deepEqual((await memberAnnouncements.json()).announcements, []);
  const adminAnnouncements = await request('/announcements', 'GET', admin.id);
  assert.equal((await adminAnnouncements.json()).announcements.length, 1);
  assert.equal((await request('/announcements', 'POST', member.id, {
    title: 'Unauthorized',
    body: 'Members cannot publish announcements.'
  })).status, 403);

  const publishResponse = await request(`/announcements/${draft._id}`, 'PATCH', admin.id, {
    title: 'Meeting confirmed',
    body: 'We will meet on Saturday.',
    category: 'Events',
    published: true,
    important: true
  });
  assert.equal(publishResponse.status, 200);
  const publishedAnnouncement = (await publishResponse.json()).announcement;
  assert.equal(publishedAnnouncement.important, true);
  assert.equal(publishedAnnouncement.published, true);
  const visibleAnnouncements = (await (await request('/announcements', 'GET', member.id)).json()).announcements;
  assert.equal(visibleAnnouncements.length, 1);
  assert.equal(visibleAnnouncements[0].title, 'Meeting confirmed');
  const memberDashboard = await request('/dashboard', 'GET', member.id);
  const dashboardData = await memberDashboard.json();
  assert.equal(dashboardData.announcements[0].important, true);

  const unpublishResponse = await request(`/announcements/${draft._id}`, 'PATCH', admin.id, { published: false });
  assert.equal(unpublishResponse.status, 200);
  assert.deepEqual((await (await request('/announcements', 'GET', member.id)).json()).announcements, []);
  const announcementDelete = await request(`/announcements/${draft._id}`, 'DELETE', admin.id);
  assert.equal(announcementDelete.status, 204);

  const regulationResponse = await request('/regulations', 'POST', admin.id, {
    title: 'Contribution schedule',
    body: 'Contributions are due by the end of each month.',
    category: 'Contributions',
    published: false
  });
  assert.equal(regulationResponse.status, 201);
  const regulation = (await regulationResponse.json()).regulation;
  assert.deepEqual((await (await request('/regulations', 'GET', member.id)).json()).regulations, []);
  const publishedRuleResponse = await request(`/regulations/${regulation._id}`, 'PATCH', admin.id, {
    published: true,
    category: 'Loans'
  });
  assert.equal(publishedRuleResponse.status, 200);
  const publishedRule = (await publishedRuleResponse.json()).regulation;
  assert.equal(publishedRule.category, 'Loans');
  assert.equal(publishedRule.published, true);
  assert.ok(publishedRule.updatedAt);
  const visibleRules = (await (await request('/regulations', 'GET', member.id)).json()).regulations;
  assert.equal(visibleRules.length, 1);
  assert.equal(visibleRules[0].title, 'Contribution schedule');
  assert.equal((await request(`/regulations/${regulation._id}`, 'PATCH', member.id, { body: 'Unauthorized edit.' })).status, 403);

  const deleteResponse = await request(`/regulations/${regulation._id}`, 'DELETE', admin.id);
  assert.equal(deleteResponse.status, 204);
  assert.equal(await Regulation.findById(regulation._id), null);
  assert.equal(await Announcement.findById(draft._id), null);
});
