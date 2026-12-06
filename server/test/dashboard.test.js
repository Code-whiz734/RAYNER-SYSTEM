const assert = require('node:assert/strict');
const cookieParser = require('cookie-parser');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const test = require('node:test');
const Member = require('../models/Member');
const MonthlyContribution = require('../models/MonthlyContribution');
const Loan = require('../models/Loan');

test('dashboards aggregate live financial records and restrict member totals to their owner', async (t) => {
  const secret = 'dashboard-test-secret';
  const database = `rayner_dashboard_test_${Date.now()}_${process.pid}`;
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
    name: 'Test Admin',
    email: 'admin@dashboard.test',
    password: 'not-a-real-password',
    role: 'admin'
  });
  const member = await Member.create({
    name: 'Dashboard Member',
    email: 'member@dashboard.test',
    password: 'not-a-real-password'
  });
  const otherMember = await Member.create({
    name: 'Other Member',
    email: 'other@dashboard.test',
    password: 'not-a-real-password'
  });
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const previousMonthDate = new Date();
  previousMonthDate.setMonth(previousMonthDate.getMonth() - 1);
  const previousMonth = `${previousMonthDate.getFullYear()}-${String(previousMonthDate.getMonth() + 1).padStart(2, '0')}`;
  await MonthlyContribution.create([
    { member: member.id, month: currentMonth, amount: 100, updatedBy: admin.id },
    { member: member.id, month: previousMonth, amount: 25, updatedBy: admin.id },
    { member: otherMember.id, month: currentMonth, amount: 900, updatedBy: admin.id }
  ]);
  await Loan.create([
    {
      member: member.id,
      principal: 400,
      profit: 40,
      amountReturned: 120,
      remainingAmount: 320,
      repayments: [{ amount: 120, month: currentMonth, principalReturned: 100, profitReturned: 20, recordedBy: admin.id }]
    },
    {
      member: otherMember.id,
      principal: 1000,
      profit: 100,
      amountReturned: 50,
      remainingAmount: 1050,
      repayments: [{ amount: 50, month: currentMonth, principalReturned: 50, profitReturned: 0, recordedBy: admin.id }]
    }
  ]);

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/dashboard', require('../routes/dashboard'));
  app.use((error, req, res, next) => {
    res.status(500).json({ message: error.message });
  });
  server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const url = `http://127.0.0.1:${server.address().port}/api/dashboard`;
  const tokenFor = (id, sessionVersion = 0) => jwt.sign({ sub: id, sessionVersion }, secret);

  const adminResponse = await fetch(url, { headers: { Cookie: `membership_session=${tokenFor(admin.id)}` } });
  assert.equal(adminResponse.status, 200);
  const adminDashboard = await adminResponse.json();
  assert.equal(adminDashboard.summary.memberCount, 2);
  assert.equal(adminDashboard.summary.totalContributions, 1025);
  assert.equal(adminDashboard.summary.totalMonthlyContributions, 1000);
  assert.equal(adminDashboard.summary.totalLoansIssued, 1400);
  assert.equal(adminDashboard.summary.loanCount, 2);
  assert.equal(adminDashboard.summary.totalRepaymentsReceived, 170);
  assert.equal(adminDashboard.summary.totalPrincipalRecovered, 150);
  assert.equal(adminDashboard.summary.totalProfitsGenerated, 20);
  assert.equal(adminDashboard.summary.outstandingLoanBalance, 1370);
  assert.equal(adminDashboard.charts.months.at(-1).month, currentMonth);
  assert.equal(adminDashboard.charts.months.at(-1).contributions, 1000);
  assert.equal(adminDashboard.charts.months.at(-1).repayments, 170);
  assert.equal(adminDashboard.recentTransactions.length, 5);

  const memberResponse = await fetch(url, { headers: { Cookie: `membership_session=${tokenFor(member.id)}` } });
  assert.equal(memberResponse.status, 200);
  const memberDashboard = await memberResponse.json();
  assert.equal(memberDashboard.summary.totalContributions, 125);
  assert.equal(memberDashboard.summary.totalLoansTaken, 400);
  assert.equal(memberDashboard.summary.totalRepaymentsMade, 120);
  assert.equal(memberDashboard.summary.outstandingLoanBalance, 320);
  assert.ok(memberDashboard.recentTransactions.every((transaction) => transaction.memberName === 'Dashboard Member'));
  assert.ok(!JSON.stringify(memberDashboard).includes('Other Member'));
});
