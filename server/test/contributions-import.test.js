const assert = require('node:assert/strict');
const express = require('express');
const test = require('node:test');
const cookieParser = require('cookie-parser');
const ExcelJS = require('exceljs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Member = require('../models/Member');
const MonthlyContribution = require('../models/MonthlyContribution');
const ContributionWorkbook = require('../models/ContributionWorkbook');
const Loan = require('../models/Loan');

test('admins can import multi-month contributions and members can download the workbook', async (t) => {
  const secret = 'contribution-import-test-secret';
  const database = `rayner_contributions_test_${Date.now()}_${process.pid}`;
  process.env.JWT_SECRET = secret;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${database}`);
  let server;
  t.after(async () => {
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  const admin = await Member.create({
    name: 'Test Administrator',
    email: 'admin@example.test',
    password: 'not-a-real-password',
    role: 'admin'
  });
  const member = await Member.create({
    name: 'Test Member',
    email: 'member@example.test',
    password: 'not-a-real-password',
    role: 'member'
  });
  const otherMember = await Member.create({
    name: 'Test Member',
    email: 'other@example.test',
    password: 'not-a-real-password',
    role: 'member'
  });
  await MonthlyContribution.create({
    member: otherMember.id,
    month: '2026-03',
    amount: 77,
    note: 'Keep existing record',
    updatedBy: admin.id
  });
  await MonthlyContribution.create({
    member: member.id,
    month: '2026-03',
    amount: 10,
    note: 'Previous payment',
    updatedBy: admin.id
  });

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/contributions', require('../routes/contributions'));
  app.use('/api/loans', require('../routes/loans'));
  app.use((error, req, res, next) => {
    res.status(500).json({ message: error.message });
  });
  server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });

  const adminToken = jwt.sign({ sub: admin.id }, secret);
  const memberToken = jwt.sign({ sub: member.id }, secret);
  const excelWorkbook = new ExcelJS.Workbook();
  excelWorkbook.addWorksheet('Contributions').addRows([
    ['Member email', 'Contribution amount', 'Month'],
    [member.email, 125.5, '2026-01']
  ]);
  const workbookBytes = Buffer.from(await excelWorkbook.xlsx.writeBuffer());
  const workbookFile = (bytes = workbookBytes) => {
    const form = new FormData();
    form.append('workbook', new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    }), 'contributions.xlsx');
    return form;
  };
  const url = `http://127.0.0.1:${server.address().port}/api/contributions`;
  const records = [
    { identifier: member.email, matchBy: 'email', month: '2026-01', amount: 125.5, note: 'January', sourceRow: 2 },
    { identifier: member.email, matchBy: 'email', month: '2026-02', amount: 250, note: '', sourceRow: 3 }
  ];

  const corruptForm = workbookFile(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  corruptForm.append('records', JSON.stringify(records));
  const corruptResponse = await fetch(`${url}/import`, {
    method: 'POST',
    headers: { Cookie: `membership_session=${adminToken}` },
    body: corruptForm
  });
  assert.equal(corruptResponse.status, 400);
  assert.match((await corruptResponse.json()).message, /not a valid \.xlsx workbook/);

  const importedForm = workbookFile();
  importedForm.append('records', JSON.stringify(records));
  const importResponse = await fetch(`${url}/import`, {
    method: 'POST',
    headers: { Cookie: `membership_session=${adminToken}` },
    body: importedForm
  });
  assert.equal(importResponse.status, 200);
  assert.deepEqual(await importResponse.json(), {
    imported: 2,
    months: ['2026-01', '2026-02'],
    workbook: {
      fileName: 'contributions.xlsx',
      months: ['2026-01', '2026-02'],
      importedCount: 2,
      uploadedAt: (await ContributionWorkbook.findById('source')).uploadedAt.toISOString()
    }
  });

  const storedRows = await MonthlyContribution.find({ member: member.id }).sort({ month: 1 });
  assert.deepEqual(storedRows.map((row) => [row.month, row.amount]), [['2026-01', 125.5], ['2026-02', 250], ['2026-03', 10]]);
  const untouchedRecord = await MonthlyContribution.findOne({ member: otherMember.id, month: '2026-03' });
  assert.equal(untouchedRecord.amount, 77);
  assert.equal(untouchedRecord.note, 'Keep existing record');

  const memberImportForm = workbookFile();
  memberImportForm.append('records', JSON.stringify(records));
  const forbiddenResponse = await fetch(`${url}/import`, {
    method: 'POST',
    headers: { Cookie: `membership_session=${memberToken}` },
    body: memberImportForm
  });
  assert.equal(forbiddenResponse.status, 403);

  const metadataResponse = await fetch(`${url}/workbook`, {
    headers: { Cookie: `membership_session=${memberToken}` }
  });
  assert.equal(metadataResponse.status, 200);
  const metadata = await metadataResponse.json();
  assert.equal(metadata.workbook.fileName, 'rayner-live-system-workbook.xlsx');
  assert.equal(metadata.workbook.contributionCount, 4);
  assert.equal(metadata.sourceWorkbook.fileName, 'contributions.xlsx');
  assert.equal(metadata.sourceWorkbook.importedCount, 2);
  assert.equal(metadata.oneDriveSource, null);

  const sourcePreviewResponse = await fetch(`${url}/workbook/source/preview`, {
    headers: { Cookie: `membership_session=${memberToken}` }
  });
  assert.equal(sourcePreviewResponse.status, 200);
  const sourcePreview = await sourcePreviewResponse.json();
  assert.equal(sourcePreview.fileName, 'contributions.xlsx');
  assert.equal(sourcePreview.worksheets[0].name, 'Contributions');
  assert.equal(sourcePreview.worksheets[0].rows[0][0], 'Member email');
  assert.equal(sourcePreview.worksheets[0].rows[1][0], member.email);
  assert.equal(sourcePreview.worksheets[0].rows[1][1], 125.5);

  const cloudSource = {
    driveId: 'drive-test-id',
    itemId: 'item-test-id',
    eTag: 'etag-test-v1',
    mapping: {
      sheetName: 'Contributions',
      memberColumn: '1',
      matchBy: 'email',
      amountColumn: '2',
      monthColumn: '3',
      noteColumn: ''
    }
  };
  const cloudImportForm = workbookFile();
  cloudImportForm.append('records', JSON.stringify(records));
  cloudImportForm.append('cloudSource', JSON.stringify(cloudSource));
  const cloudImportResponse = await fetch(`${url}/import`, {
    method: 'POST',
    headers: { Cookie: `membership_session=${adminToken}` },
    body: cloudImportForm
  });
  assert.equal(cloudImportResponse.status, 200);
  const adminWorkbookMetadata = await fetch(`${url}/workbook`, {
    headers: { Cookie: `membership_session=${adminToken}` }
  });
  const adminWorkbook = await adminWorkbookMetadata.json();
  assert.equal(adminWorkbook.oneDriveSource.driveId, cloudSource.driveId);
  assert.equal(adminWorkbook.oneDriveSource.itemId, cloudSource.itemId);
  assert.deepEqual(adminWorkbook.oneDriveSource.mapping, cloudSource.mapping);
  const memberWorkbookMetadata = await fetch(`${url}/workbook`, {
    headers: { Cookie: `membership_session=${memberToken}` }
  });
  assert.equal((await memberWorkbookMetadata.json()).oneDriveSource, null);
  const forbiddenDisconnect = await fetch(`${url}/workbook/onedrive`, {
    method: 'DELETE',
    headers: { Cookie: `membership_session=${memberToken}` }
  });
  assert.equal(forbiddenDisconnect.status, 403);

  const memberLedgerResponse = await fetch(`${url}/workbook/ledger`, {
    headers: { Cookie: `membership_session=${memberToken}` }
  });
  assert.equal(memberLedgerResponse.status, 200);
  const memberLedger = await memberLedgerResponse.json();
  assert.equal(memberLedger.contributions[0].member, member.name);
  assert.equal(memberLedger.contributions[0].amount, 125.5);
  assert.equal(memberLedger.contributions.length, 3);
  assert.equal(memberLedger.contributions.some((record) => record.amount === 77), false);
  assert.equal(Object.hasOwn(memberLedger.contributions[0], 'email'), false);

  const memberWorkbookDownload = await fetch(`${url}/workbook/file`, {
    headers: { Cookie: `membership_session=${memberToken}` }
  });
  assert.equal(memberWorkbookDownload.status, 200);
  assert.match(memberWorkbookDownload.headers.get('content-disposition'), /rayner-live-system-workbook\.xlsx/);
  const memberWorkbook = new ExcelJS.Workbook();
  await memberWorkbook.xlsx.load(Buffer.from(await memberWorkbookDownload.arrayBuffer()));
  assert.deepEqual(memberWorkbook.worksheets.map((sheet) => sheet.name), [
    'Members',
    'Monthly Contributions',
    'Loans Issued',
    'Loan Repayments',
    'Financial Summary'
  ]);
  assert.equal(memberWorkbook.getWorksheet('Monthly Contributions').rowCount, 4);
  assert.equal(memberWorkbook.getWorksheet('Financial Summary').getCell('B2').value.result, 385.5);
  const memberEmails = memberWorkbook.getWorksheet('Members').getColumn(3).values;
  assert.ok(memberEmails.includes(member.email));
  assert.equal(memberEmails.includes(otherMember.email), false);

  const downloadResponse = await fetch(`${url}/workbook/file`, {
    headers: { Cookie: `membership_session=${adminToken}` }
  });
  assert.equal(downloadResponse.status, 200);
  assert.match(downloadResponse.headers.get('content-disposition'), /attachment; filename="rayner-live-system-workbook\.xlsx"/);
  const liveWorkbook = new ExcelJS.Workbook();
  await liveWorkbook.xlsx.load(Buffer.from(await downloadResponse.arrayBuffer()));
  assert.equal(liveWorkbook.getWorksheet('Monthly Contributions').getRow(2).getCell(3).value, 125.5);
  assert.equal(liveWorkbook.getWorksheet('Financial Summary').getCell('B2').value.result, 462.5);

  const sourceDownloadResponse = await fetch(`${url}/workbook/source/file`, {
    headers: { Cookie: `membership_session=${adminToken}` }
  });
  assert.equal(sourceDownloadResponse.status, 200);
  assert.deepEqual(Buffer.from(await sourceDownloadResponse.arrayBuffer()), workbookBytes);
  const memberSourceResponse = await fetch(`${url}/workbook/source/file`, {
    headers: { Cookie: `membership_session=${memberToken}` }
  });
  assert.equal(memberSourceResponse.status, 200);
  assert.deepEqual(Buffer.from(await memberSourceResponse.arrayBuffer()), workbookBytes);
  const unauthenticatedSourceResponse = await fetch(`${url}/workbook/source/file`);
  assert.equal(unauthenticatedSourceResponse.status, 401);

  const memberOpenTokenResponse = await fetch(`${url}/workbook/source/open-token`, {
    method: 'POST',
    headers: { Cookie: `membership_session=${memberToken}` }
  });
  assert.equal(memberOpenTokenResponse.status, 200);
  const { token: memberOpenToken } = await memberOpenTokenResponse.json();
  const memberExcelOpenResponse = await fetch(`${url}/workbook/source/file?openToken=${encodeURIComponent(memberOpenToken)}`);
  assert.equal(memberExcelOpenResponse.status, 200);
  assert.deepEqual(Buffer.from(await memberExcelOpenResponse.arrayBuffer()), workbookBytes);
  const wrongPurposeToken = jwt.sign({
    sub: member.id,
    sessionVersion: member.sessionVersion ?? 0,
    purpose: 'other'
  }, secret, { expiresIn: '2m' });
  const invalidExcelOpenResponse = await fetch(`${url}/workbook/source/file?openToken=${encodeURIComponent(wrongPurposeToken)}`);
  assert.equal(invalidExcelOpenResponse.status, 401);

  const createdLoanResponse = await fetch('http://127.0.0.1:' + server.address().port + '/api/loans', {
    method: 'POST',
    headers: {
      Cookie: `membership_session=${adminToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ memberId: member.id, principal: 100, profit: 20, purpose: 'Member loan' })
  });
  assert.equal(createdLoanResponse.status, 201);
  const loan = (await createdLoanResponse.json()).loan;

  const rejectedEntryResponse = await fetch(`${url}/entries`, {
    method: 'POST',
    headers: {
      Cookie: `membership_session=${adminToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      memberId: member.id,
      month: '2026-03',
      contributionAmount: 5,
      loanId: loan._id,
      principalReturned: 100,
      profitReturned: 21
    })
  });
  assert.equal(rejectedEntryResponse.status, 400);
  assert.equal((await MonthlyContribution.findOne({ member: member.id, month: '2026-03' })).amount, 10);

  const forbiddenEntryResponse = await fetch(`${url}/entries`, {
    method: 'POST',
    headers: {
      Cookie: `membership_session=${memberToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ memberId: member.id, month: '2026-03', contributionAmount: 5 })
  });
  assert.equal(forbiddenEntryResponse.status, 403);
  const forbiddenEditResponse = await fetch(`${url}/2026-03/${member.id}`, {
    method: 'PUT',
    headers: {
      Cookie: `membership_session=${memberToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ amount: 500 })
  });
  assert.equal(forbiddenEditResponse.status, 403);

  const entryResponse = await fetch(`${url}/entries`, {
    method: 'POST',
    headers: {
      Cookie: `membership_session=${adminToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      memberId: member.id,
      month: '2026-03',
      contributionAmount: 22.5,
      loanId: loan._id,
      principalReturned: 30,
      profitReturned: 5,
      note: 'March payment'
    })
  });
  assert.equal(entryResponse.status, 201);
  const savedEntry = await entryResponse.json();
  assert.equal(savedEntry.contribution.amount, 32.5);
  assert.equal(savedEntry.loan.amountReturned, 35);
  assert.equal(savedEntry.loan.remainingAmount, 85);
  assert.equal(savedEntry.loan.repayments[0].month, '2026-03');
  assert.equal(savedEntry.loan.repayments[0].principalReturned, 30);
  assert.equal(savedEntry.loan.repayments[0].profitReturned, 5);

  const loanBaseUrl = `http://127.0.0.1:${server.address().port}/api/loans`;
  const splitRepaymentResponse = await fetch(`${loanBaseUrl}/${loan._id}/repayments`, {
    method: 'POST',
    headers: {
      Cookie: `membership_session=${adminToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ month: '2026-04', principalReturned: 8, profitReturned: 2 })
  });
  assert.equal(splitRepaymentResponse.status, 200);
  const memberLoansResponse = await fetch(loanBaseUrl, {
    headers: { Cookie: `membership_session=${memberToken}` }
  });
  const memberLoan = (await memberLoansResponse.json()).loans[0];
  assert.equal(memberLoan.amountReturned, 45);
  assert.equal(memberLoan.repayments[1].month, '2026-04');
  assert.equal(memberLoan.repayments[1].principalReturned, 8);
  assert.equal(memberLoan.repayments[1].profitReturned, 2);

  const memberMarchResponse = await fetch(`${url}/2026-03`, {
    headers: { Cookie: `membership_session=${memberToken}` }
  });
  assert.equal((await memberMarchResponse.json()).contribution.amount, 32.5);

  const memberHistoryResponse = await fetch(`${url}/history/2026`, {
    headers: { Cookie: `membership_session=${memberToken}` }
  });
  const memberHistory = await memberHistoryResponse.json();
  assert.equal(memberHistory.total, 408);
  assert.equal(memberHistory.recordCount, 3);
  assert.equal(memberHistory.months[0].total, 125.5);
  const adminHistoryResponse = await fetch(`${url}/history/2026`, {
    headers: { Cookie: `membership_session=${adminToken}` }
  });
  const adminHistory = await adminHistoryResponse.json();
  assert.equal(adminHistory.total, 485);
  assert.equal(adminHistory.recordCount, 4);

  const updatedMemberLedgerResponse = await fetch(`${url}/workbook/ledger`, {
    headers: { Cookie: `membership_session=${memberToken}` }
  });
  const updatedMemberLedger = await updatedMemberLedgerResponse.json();
  assert.ok(updatedMemberLedger.contributions.some((record) => record.month === '2026-03' && record.member === member.name && record.amount === 32.5));
  assert.equal(updatedMemberLedger.repayments[0].principalReturned, 30);
  assert.equal(updatedMemberLedger.repayments[0].profitReturned, 5);

  const refreshedWorkbookResponse = await fetch(`${url}/workbook/file`, {
    headers: { Cookie: `membership_session=${adminToken}` }
  });
  const refreshedWorkbook = new ExcelJS.Workbook();
  await refreshedWorkbook.xlsx.load(Buffer.from(await refreshedWorkbookResponse.arrayBuffer()));
  const repaymentRow = refreshedWorkbook.getWorksheet('Loan Repayments').getRow(2);
  assert.equal(repaymentRow.getCell(7).value, '2026-03');
  assert.equal(repaymentRow.getCell(3).value, 35);
  assert.equal(repaymentRow.getCell(4).value, 30);
  assert.equal(repaymentRow.getCell(5).value, 5);
  const nextRepaymentRow = refreshedWorkbook.getWorksheet('Loan Repayments').getRow(3);
  assert.equal(nextRepaymentRow.getCell(7).value, '2026-04');
  assert.equal(nextRepaymentRow.getCell(3).value, 10);

  const invalidForm = workbookFile();
  invalidForm.append('records', JSON.stringify([records[0], records[0]]));
  const invalidResponse = await fetch(`${url}/import`, {
    method: 'POST',
    headers: { Cookie: `membership_session=${adminToken}` },
    body: invalidForm
  });
  assert.equal(invalidResponse.status, 400);
  assert.equal((await MonthlyContribution.find({ member: member.id })).length, 3);

  const ambiguousForm = workbookFile();
  ambiguousForm.append('records', JSON.stringify([
    { identifier: 'Test Member', matchBy: 'name', month: '2026-03', amount: 1, note: '', sourceRow: 2 }
  ]));
  const ambiguousResponse = await fetch(`${url}/import`, {
    method: 'POST',
    headers: { Cookie: `membership_session=${adminToken}` },
    body: ambiguousForm
  });
  assert.equal(ambiguousResponse.status, 400);
  assert.match((await ambiguousResponse.json()).issues[0], /matches more than one member/);

  const physicalWorkbook = new ExcelJS.Workbook();
  physicalWorkbook.addWorksheet('Physical register').addRows([
    ['Member', 'Contribution'],
    ['Test Member', 900]
  ]);
  const physicalWorkbookBytes = Buffer.from(await physicalWorkbook.xlsx.writeBuffer());
  const physicalWorkbookForm = new FormData();
  physicalWorkbookForm.append('workbook', new Blob([physicalWorkbookBytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  }), 'physical-register.xlsx');
  const sourceUploadResponse = await fetch(`${url}/workbook/source`, {
    method: 'POST',
    headers: { Cookie: `membership_session=${adminToken}` },
    body: physicalWorkbookForm
  });
  assert.equal(sourceUploadResponse.status, 201);
  const sourceUploadResult = await sourceUploadResponse.json();
  assert.equal(sourceUploadResult.sourceWorkbook.fileName, 'physical-register.xlsx');
  assert.equal(sourceUploadResult.sourceWorkbook.importedCount, 0);
  assert.equal((await ContributionWorkbook.findById('source')).oneDrive, undefined);
  assert.equal((await MonthlyContribution.findOne({ member: member.id, month: '2026-03' })).amount, 32.5);

  const physicalPreviewResponse = await fetch(`${url}/workbook/source/preview`, {
    headers: { Cookie: `membership_session=${memberToken}` }
  });
  const physicalPreview = await physicalPreviewResponse.json();
  assert.equal(physicalPreview.fileName, 'physical-register.xlsx');
  assert.equal(physicalPreview.worksheets[0].name, 'Physical register');
  assert.equal(physicalPreview.worksheets[0].rows[1][1], 900);

  const restrictSourceAccess = await fetch(`${url}/workbook/source/access`, {
    method: 'PATCH',
    headers: {
      Cookie: `membership_session=${adminToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ availableToMembers: false })
  });
  assert.equal(restrictSourceAccess.status, 200);
  const restrictedDownload = await fetch(`${url}/workbook/source/file`, {
    headers: { Cookie: `membership_session=${memberToken}` }
  });
  assert.equal(restrictedDownload.status, 403);
  const restoreSourceAccess = await fetch(`${url}/workbook/source/access`, {
    method: 'PATCH',
    headers: {
      Cookie: `membership_session=${adminToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ availableToMembers: true })
  });
  assert.equal(restoreSourceAccess.status, 200);

  const forbiddenSourceUpload = await fetch(`${url}/workbook/source`, {
    method: 'POST',
    headers: { Cookie: `membership_session=${memberToken}` },
    body: physicalWorkbookForm
  });
  assert.equal(forbiddenSourceUpload.status, 403);

  const invalidXlsForm = new FormData();
  invalidXlsForm.append('workbook', new Blob([Buffer.from('not an Excel file')]), 'invalid.xls');
  const invalidXlsResponse = await fetch(`${url}/workbook/source`, {
    method: 'POST',
    headers: { Cookie: `membership_session=${adminToken}` },
    body: invalidXlsForm
  });
  assert.equal(invalidXlsResponse.status, 400);

  const forbiddenSourceDelete = await fetch(`${url}/workbook/source`, {
    method: 'DELETE',
    headers: { Cookie: `membership_session=${memberToken}` }
  });
  assert.equal(forbiddenSourceDelete.status, 403);
  const sourceDelete = await fetch(`${url}/workbook/source`, {
    method: 'DELETE',
    headers: { Cookie: `membership_session=${adminToken}` }
  });
  assert.equal(sourceDelete.status, 204);
  const missingSourceDownload = await fetch(`${url}/workbook/source/file`, {
    headers: { Cookie: `membership_session=${memberToken}` }
  });
  assert.equal(missingSourceDownload.status, 404);

  assert.ok(await Member.findById(otherMember.id));
});
