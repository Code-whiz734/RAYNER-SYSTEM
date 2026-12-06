const assert = require('node:assert/strict');
const cookieParser = require('cookie-parser');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const test = require('node:test');
const Loan = require('../models/Loan');
const Member = require('../models/Member');

test('loan dates and repayment edits preserve balances and authorization', async (t) => {
  const secret = 'loan-management-test-secret';
  const database = `rayner_loan_management_test_${Date.now()}_${process.pid}`;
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
    name: 'Loan Administrator',
    email: 'loan-admin@example.test',
    password: 'not-a-real-password',
    role: 'admin'
  });
  const member = await Member.create({
    name: 'Loan Member',
    email: 'loan-member@example.test',
    password: 'not-a-real-password'
  });
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/loans', require('../routes/loans'));
  app.use((error, req, res, next) => res.status(500).json({ message: error.message }));
  server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });

  const url = `http://127.0.0.1:${server.address().port}/api/loans`;
  const token = (id) => jwt.sign({ sub: id }, secret);
  const request = (path, method, id, body) => fetch(`${url}${path}`, {
    method,
    headers: {
      Cookie: `membership_session=${token(id)}`,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const invalidDateResponse = await request('/', 'POST', admin.id, {
    memberId: member.id,
    principal: 100,
    profit: 20,
    issuedAt: '2026-02-02',
    dueAt: '2026-02-01'
  });
  assert.equal(invalidDateResponse.status, 400);

  const createResponse = await request('/', 'POST', admin.id, {
    memberId: member.id,
    principal: 100,
    profit: 20,
    issuedAt: '2020-01-02',
    dueAt: '2020-02-01',
    purpose: 'Business expenses'
  });
  assert.equal(createResponse.status, 201);
  const createdLoan = (await createResponse.json()).loan;
  assert.equal(createdLoan.issuedAt.slice(0, 10), '2020-01-02');
  assert.equal(createdLoan.dueAt.slice(0, 10), '2020-02-01');
  assert.equal(createdLoan.status, 'overdue');

  const repaymentResponse = await request(`/${createdLoan._id}/repayments`, 'POST', admin.id, {
    month: '2026-01',
    paidAt: '2026-01-15',
    principalReturned: 20,
    profitReturned: 3,
    note: 'First transfer'
  });
  assert.equal(repaymentResponse.status, 200);
  const repaymentLoan = (await repaymentResponse.json()).loan;
  const repaymentId = repaymentLoan.repayments[0]._id;
  assert.equal(repaymentLoan.remainingAmount, 97);
  assert.equal(repaymentLoan.repayments[0].paidAt.slice(0, 10), '2026-01-15');

  const editResponse = await request(`/${createdLoan._id}/repayments/${repaymentId}`, 'PATCH', admin.id, {
    month: '2026-01',
    paidAt: '2026-01-20',
    principalReturned: 10,
    profitReturned: 5,
    note: 'Corrected transfer'
  });
  assert.equal(editResponse.status, 200);
  const editedLoan = (await editResponse.json()).loan;
  assert.equal(editedLoan.repayments[0].amount, 15);
  assert.equal(editedLoan.amountReturned, 15);
  assert.equal(editedLoan.remainingAmount, 105);
  assert.equal(editedLoan.repayments[0].paidAt.slice(0, 10), '2026-01-20');

  const invalidTermsResponse = await request(`/${createdLoan._id}`, 'PATCH', admin.id, {
    principal: 9,
    profit: 20
  });
  assert.equal(invalidTermsResponse.status, 400);
  assert.equal((await Loan.findById(createdLoan._id)).principal, 100);

  const invalidEditResponse = await request(`/${createdLoan._id}/repayments/${repaymentId}`, 'PATCH', admin.id, {
    month: '2026-01',
    paidAt: '2026-01-20',
    principalReturned: 101,
    profitReturned: 5
  });
  assert.equal(invalidEditResponse.status, 400);
  assert.equal((await Loan.findById(createdLoan._id)).remainingAmount, 105);

  const protectedDeleteResponse = await request(`/${createdLoan._id}`, 'DELETE', admin.id);
  assert.equal(protectedDeleteResponse.status, 409);
  assert.equal((await Loan.findById(createdLoan._id)).repayments.length, 1);

  const emptyLoanResponse = await request('/', 'POST', admin.id, {
    memberId: member.id,
    principal: 50,
    profit: 5,
    issuedAt: '2026-01-02'
  });
  const emptyLoanId = (await emptyLoanResponse.json()).loan._id;
  assert.equal((await request(`/${emptyLoanId}`, 'DELETE', admin.id)).status, 204);

  const forbiddenEditResponse = await request(`/${createdLoan._id}/repayments/${repaymentId}`, 'PATCH', member.id, {
    amount: 10
  });
  assert.equal(forbiddenEditResponse.status, 403);
});
