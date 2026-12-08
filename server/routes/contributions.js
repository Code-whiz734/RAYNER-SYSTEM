const express = require('express');
const mongoose = require('mongoose');
const Member = require('../models/Member');
const MonthlyContribution = require('../models/MonthlyContribution');
const Loan = require('../models/Loan');
const SystemSetting = require('../models/SystemSetting');
const ContributionWorkbook = require('../models/ContributionWorkbook');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const multer = require('multer');
const ExcelJS = require('exceljs');
const jwt = require('jsonwebtoken');

const router = express.Router();
router.use((req, res, next) => {
  if (req.method !== 'GET' || req.path !== '/workbook/source/file' || typeof req.query.openToken !== 'string') {
    return requireAuth(req, res, next);
  }

  let payload;
  try {
    payload = jwt.verify(req.query.openToken, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ message: 'This Excel link has expired. Please try again.' });
  }
  if (payload.purpose !== 'source-workbook-open' || typeof payload.sub !== 'string') {
    return res.status(401).json({ message: 'This Excel link is not valid.' });
  }

  Member.findById(payload.sub).select('-password -ledger')
    .then((member) => {
      if (!member || member.active === false
        || (payload.sessionVersion ?? 0) !== (member.sessionVersion ?? 0)) {
        return res.status(401).json({ message: 'This Excel link is no longer valid. Please try again.' });
      }
      req.member = member;
      next();
    })
    .catch(next);
});

const uploadWorkbook = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, fieldSize: 2 * 1024 * 1024, files: 1, fields: 2 }
});

function validMonth(month) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month || '');
}

function validColumnIndex(value) {
  return /^\d+$/.test(String(value || '')) && Number(value) >= 1 && Number(value) <= 16384;
}

function normalizeIdentifier(value, matchBy) {
  const text = String(value || '').trim();
  if (matchBy === 'email') return text.toLowerCase();
  if (matchBy === 'phone') return text.replace(/[^\d+]/g, '');
  return text.toLowerCase().replace(/\s+/g, ' ');
}

function safeFileName(fileName) {
  return String(fileName || '')
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    .replace(/[^\w .()-]/g, '_')
    .slice(0, 120) || 'contributions.xlsx';
}

function workbookFinanceFilter(member) {
  return member.role === 'admin' ? {} : { member: member.id };
}

function isLegacyXls(file) {
  const signature = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  return file.buffer.length >= 512 && file.buffer.subarray(0, signature.length).equals(signature);
}

function workbookCellValue(value) {
  if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value ?? '';
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value.richText)) return value.richText.map((part) => part.text || '').join('');
  if (typeof value.text === 'string') return value.text;
  if (Object.prototype.hasOwnProperty.call(value, 'result')) return workbookCellValue(value.result);
  if (typeof value.formula === 'string') return `=${value.formula}`;
  if (typeof value.error === 'string') return value.error;
  return JSON.stringify(value);
}

function handleWorkbookUpload(req, res, next) {
  uploadWorkbook.single('workbook')(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      const message = error.code === 'LIMIT_FILE_SIZE'
        ? 'The workbook must be 5 MB or smaller.'
        : 'The workbook upload is invalid or too large.';
      return res.status(400).json({ message });
    }
    next(error);
  });
}

router.get('/settings', async (req, res, next) => {
  try {
    const settings = await SystemSetting.findById('membership');
    res.json({ monthlyContribution: settings?.monthlyContribution ?? 150 });
  } catch (error) { next(error); }
});

router.get('/workbook', async (req, res, next) => {
  try {
    const [months, contributionCount, loans, sourceWorkbook] = await Promise.all([
      MonthlyContribution.distinct('month'),
      MonthlyContribution.countDocuments(),
      Loan.find({ 'repayments.0': { $exists: true } }).select('repayments').lean(),
      ContributionWorkbook.findById('source').select('fileName months importedCount uploadedAt availableToMembers oneDrive')
        .then((source) => source || ContributionWorkbook.findById('current').select('fileName months importedCount uploadedAt availableToMembers oneDrive'))
    ]);
    const repaymentCount = loans.reduce((total, loan) => total + loan.repayments.length, 0);
    res.json({
      workbook: {
        fileName: 'rayner-live-system-workbook.xlsx',
        months: months.sort(),
        contributionCount,
        repaymentCount
      },
      sourceWorkbook: sourceWorkbook && (req.member.role === 'admin' || sourceWorkbook.availableToMembers !== false) ? {
        fileName: sourceWorkbook.fileName,
        months: sourceWorkbook.months,
        importedCount: sourceWorkbook.importedCount,
        uploadedAt: sourceWorkbook.uploadedAt,
        availableToMembers: sourceWorkbook.availableToMembers !== false
      } : null,
      oneDriveSource: req.member.role === 'admin' && sourceWorkbook?.oneDrive ? {
        driveId: sourceWorkbook.oneDrive.driveId,
        itemId: sourceWorkbook.oneDrive.itemId,
        eTag: sourceWorkbook.oneDrive.eTag,
        mapping: sourceWorkbook.oneDrive.mapping,
        syncedAt: sourceWorkbook.oneDrive.syncedAt,
        fileName: sourceWorkbook.fileName
      } : null
    });
  } catch (error) { next(error); }
});

router.get('/workbook/ledger', async (req, res, next) => {
  try {
    const financeFilter = workbookFinanceFilter(req.member);
    const [members, contributions, loans] = await Promise.all([
      Member.find({ role: 'member' }).select('name email phone active createdAt').sort({ name: 1 }),
      MonthlyContribution.find(financeFilter).populate('member', 'name').sort({ month: 1 }),
      Loan.find(financeFilter).populate('member', 'name').sort({ issuedAt: 1, createdAt: 1 })
    ]);
    const repayments = loans.flatMap((loan) => loan.repayments.map((repayment) => ({
      loanId: loan.id,
      month: repayment.month || '',
      member: loan.member?.name || 'Former member',
      loan: loan.purpose,
      principalReturned: repayment.principalReturned ?? null,
      profitReturned: repayment.profitReturned ?? null,
      amount: repayment.amount,
      note: repayment.note,
      recordedAt: repayment.paidAt || repayment.createdAt
    })));
    res.json({
      members: members.map((member) => ({
        id: member.id,
        name: member.name,
        email: req.member.role === 'admin' || member.id === req.member.id ? member.email : '',
        phone: req.member.role === 'admin' || member.id === req.member.id ? member.phone : '',
        status: member.active === false ? 'Inactive' : 'Active',
        registeredAt: member.createdAt
      })),
      contributions: contributions.map((record) => ({
        month: record.month,
        member: record.member?.name || 'Former member',
        amount: record.amount,
        note: record.note,
        recordedAt: record.recordedAt
      })),
      loans: loans.map((loan) => ({
        id: loan.id,
        member: loan.member?.name || 'Former member',
        principal: loan.principal,
        profit: loan.profit,
        issuedAt: loan.issuedAt || loan.createdAt,
        dueAt: loan.dueAt,
        status: loan.remainingAmount <= 0
          ? 'Completed'
          : loan.dueAt && loan.dueAt < new Date(new Date().toISOString().slice(0, 10))
            ? 'Overdue'
            : 'Active',
        remaining: loan.remainingAmount
      })),
      repayments,
      summary: {
        totalContributions: contributions.reduce((total, record) => total + record.amount, 0),
        totalLoansIssued: loans.reduce((total, loan) => total + loan.principal, 0),
        totalRepayments: repayments.reduce((total, repayment) => total + repayment.amount, 0),
        totalProfitReceived: repayments.reduce((total, repayment) => total + (repayment.profitReturned || 0), 0),
        outstandingBalance: loans.reduce((total, loan) => total + loan.remainingAmount, 0)
      }
    });
  } catch (error) { next(error); }
});

router.post('/workbook/source', requireAdmin, handleWorkbookUpload, async (req, res, next) => {
  try {
    const file = req.file;
    const extension = file?.originalname.toLowerCase().match(/\.(xlsx|xls)$/)?.[1];
    if (!file || !extension) return res.status(400).json({ message: 'Choose a valid .xlsx or .xls workbook.' });
    if (extension === 'xlsx') {
      if (file.buffer[0] !== 0x50 || file.buffer[1] !== 0x4b) {
        return res.status(400).json({ message: 'The uploaded file is not a valid .xlsx workbook.' });
      }
      const workbook = new ExcelJS.Workbook();
      try {
        await workbook.xlsx.load(file.buffer);
      } catch {
        return res.status(400).json({ message: 'The uploaded file is not a valid .xlsx workbook.' });
      }
      if (workbook.worksheets.length === 0) {
        return res.status(400).json({ message: 'The workbook must contain at least one worksheet.' });
      }
    } else if (!isLegacyXls(file)) {
      return res.status(400).json({ message: 'The uploaded file is not a valid legacy .xls workbook.' });
    }

    const uploadedAt = new Date();
    const storedWorkbook = await ContributionWorkbook.findByIdAndUpdate('source', {
      $set: {
        fileName: safeFileName(file.originalname),
        data: file.buffer,
        months: [],
        importedCount: 0,
        availableToMembers: req.body.availableToMembers !== 'false',
        uploadedBy: req.member.id,
        uploadedAt
      },
      $unset: { oneDrive: 1 }
    }, { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true })
      .select('fileName months importedCount uploadedAt');
    res.status(201).json({
      sourceWorkbook: {
        fileName: storedWorkbook.fileName,
        months: storedWorkbook.months,
        importedCount: storedWorkbook.importedCount,
        uploadedAt: storedWorkbook.uploadedAt
      }
    });
  } catch (error) { next(error); }
});

router.get('/workbook/source/preview', async (req, res, next) => {
  try {
    const storedWorkbook = await ContributionWorkbook.findById('source').select('fileName data uploadedAt availableToMembers')
      .then((source) => source || ContributionWorkbook.findById('current').select('fileName data uploadedAt availableToMembers'));
    if (!storedWorkbook) return res.status(404).json({ message: 'No imported source workbook has been uploaded.' });
    if (req.member.role !== 'admin' && storedWorkbook.availableToMembers === false) {
      return res.status(403).json({ message: 'The uploaded workbook is not currently available to members.' });
    }
    if (storedWorkbook.fileName.toLowerCase().endsWith('.xls')) {
      return res.status(415).json({ message: 'Legacy .xls files can be downloaded directly; this preview supports .xlsx files.' });
    }

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(storedWorkbook.data);
    const rowLimit = 1000;
    const columnLimit = 50;
    const worksheets = workbook.worksheets.map((sheet) => {
      const columnCount = Math.min(sheet.actualColumnCount, columnLimit);
      const rowCount = Math.min(sheet.actualRowCount, rowLimit);
      const rows = [];
      for (let rowNumber = 1; rowNumber <= rowCount; rowNumber += 1) {
        const row = sheet.getRow(rowNumber);
        rows.push(Array.from({ length: columnCount }, (_, columnIndex) =>
          workbookCellValue(row.getCell(columnIndex + 1).value)
        ));
      }
      return {
        name: sheet.name,
        rows,
        totalRows: sheet.actualRowCount,
        totalColumns: sheet.actualColumnCount,
        truncated: sheet.actualRowCount > rowLimit || sheet.actualColumnCount > columnLimit
      };
    });
    res.json({
      fileName: storedWorkbook.fileName,
      uploadedAt: storedWorkbook.uploadedAt,
      worksheets
    });
  } catch (error) { next(error); }
});

router.get('/workbook/file', async (req, res, next) => {
  try {
    const financeFilter = workbookFinanceFilter(req.member);
    const isAdmin = req.member.role === 'admin';
    const [members, contributions, loans] = await Promise.all([
      Member.find({ role: 'member' })
        .select('name email phone active createdAt')
        .sort({ name: 1 }),
      MonthlyContribution.find(financeFilter).populate('member', 'name').sort({ month: 1 }),
      Loan.find(financeFilter).populate('member', 'name').sort({ issuedAt: 1, createdAt: 1 })
    ]);
    const workbook = new ExcelJS.Workbook();
    workbook.calcProperties.fullCalcOnLoad = true;
    const membersSheet = workbook.addWorksheet('Members');
    membersSheet.columns = [
      { header: 'Member ID', key: 'id', width: 28 },
      { header: 'Full name', key: 'name', width: 28 },
      { header: 'Email', key: 'email', width: 32 },
      { header: 'Phone', key: 'phone', width: 20 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Registration date', key: 'registeredAt', width: 22 }
    ];
    membersSheet.addRows(members.map((member) => ({
      id: member.id,
      name: member.name,
      email: isAdmin || member.id === req.member.id ? member.email : '',
      phone: isAdmin || member.id === req.member.id ? member.phone : '',
      status: member.active === false ? 'Inactive' : 'Active',
      registeredAt: member.createdAt
    })));

    const contributionSheet = workbook.addWorksheet('Monthly Contributions');
    contributionSheet.columns = [
      { header: 'Member', key: 'member', width: 28 },
      { header: 'Contribution period', key: 'month', width: 20 },
      { header: 'Amount (KSh)', key: 'amount', width: 20 },
      { header: 'Transaction date', key: 'recordedAt', width: 22 },
      { header: 'Note', key: 'note', width: 32 }
    ];
    contributionSheet.addRows(contributions.map((record) => ({
      member: record.member?.name || 'Former member',
      month: record.month,
      amount: record.amount,
      recordedAt: record.recordedAt,
      note: record.note
    })));

    const loansSheet = workbook.addWorksheet('Loans Issued');
    loansSheet.columns = [
      { header: 'Loan ID', key: 'id', width: 28 },
      { header: 'Borrower', key: 'member', width: 28 },
      { header: 'Principal (KSh)', key: 'principal', width: 20 },
      { header: 'Agreed profit (KSh)', key: 'profit', width: 22 },
      { header: 'Issued on', key: 'issuedAt', width: 20 },
      { header: 'Repayment deadline', key: 'dueAt', width: 22 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Outstanding (KSh)', key: 'remaining', width: 22 }
    ];
    const today = new Date(new Date().toISOString().slice(0, 10));
    loansSheet.addRows(loans.map((loan) => ({
      id: loan.id,
      member: loan.member?.name || 'Former member',
      principal: loan.principal,
      profit: loan.profit,
      issuedAt: loan.issuedAt || loan.createdAt,
      dueAt: loan.dueAt || '',
      status: loan.remainingAmount <= 0 ? 'Completed' : loan.dueAt && loan.dueAt < today ? 'Overdue' : 'Active',
      remaining: loan.remainingAmount
    })));

    const repaymentSheet = workbook.addWorksheet('Loan Repayments');
    repaymentSheet.columns = [
      { header: 'Loan ID', key: 'loanId', width: 28 },
      { header: 'Borrower', key: 'member', width: 28 },
      { header: 'Repayment amount (KSh)', key: 'amount', width: 24 },
      { header: 'Principal recovered (KSh)', key: 'principalReturned', width: 28 },
      { header: 'Profit received (KSh)', key: 'profitReturned', width: 24 },
      { header: 'Repayment date', key: 'paidAt', width: 22 },
      { header: 'Contribution month', key: 'month', width: 22 },
      { header: 'Note', key: 'note', width: 32 }
    ];
    repaymentSheet.addRows(loans.flatMap((loan) => loan.repayments.map((repayment) => ({
      loanId: loan.id,
      member: loan.member?.name || 'Former member',
      amount: repayment.amount,
      principalReturned: repayment.principalReturned ?? '',
      profitReturned: repayment.profitReturned ?? '',
      paidAt: repayment.paidAt || repayment.createdAt,
      month: repayment.month || '',
      note: repayment.note
    }))));

    const totalContributions = contributions.reduce((total, record) => total + record.amount, 0);
    const totalLoansIssued = loans.reduce((total, loan) => total + loan.principal, 0);
    const totalRepayments = loans.reduce((total, loan) => total + loan.repayments.reduce((sum, repayment) => sum + repayment.amount, 0), 0);
    const totalPrincipalRecovered = loans.reduce((total, loan) => total + loan.repayments.reduce((sum, repayment) => sum + (repayment.principalReturned || 0), 0), 0);
    const totalProfitReceived = loans.reduce((total, loan) => total + loan.repayments.reduce((sum, repayment) => sum + (repayment.profitReturned || 0), 0), 0);
    const totalOutstanding = loans.reduce((total, loan) => total + loan.remainingAmount, 0);
    const summarySheet = workbook.addWorksheet('Financial Summary');
    summarySheet.columns = [
      { header: 'Financial metric', key: 'metric', width: 34 },
      { header: 'Amount (KSh)', key: 'amount', width: 24 }
    ];
    const lastContributionRow = Math.max(contributions.length + 1, 2);
    const lastLoanRow = Math.max(loans.length + 1, 2);
    const lastRepaymentRow = Math.max(repaymentSheet.rowCount, 2);
    summarySheet.addRows([
      { metric: 'Total contributions', amount: { formula: `SUM('Monthly Contributions'!C2:C${lastContributionRow})`, result: totalContributions } },
      { metric: 'Loans issued (principal)', amount: { formula: `SUM('Loans Issued'!C2:C${lastLoanRow})`, result: totalLoansIssued } },
      { metric: 'Repayments received', amount: { formula: `SUM('Loan Repayments'!C2:C${lastRepaymentRow})`, result: totalRepayments } },
      { metric: 'Principal recovered', amount: { formula: `SUM('Loan Repayments'!D2:D${lastRepaymentRow})`, result: totalPrincipalRecovered } },
      { metric: 'Profits earned', amount: { formula: `SUM('Loan Repayments'!E2:E${lastRepaymentRow})`, result: totalProfitReceived } },
      { metric: 'Outstanding balances', amount: { formula: `SUM('Loans Issued'!H2:H${lastLoanRow})`, result: totalOutstanding } }
    ]);

    for (const sheet of workbook.worksheets) {
      sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF315A8B' } };
      sheet.views = [{ state: 'frozen', ySplit: 1 }];
      if (sheet !== summarySheet) sheet.autoFilter = { from: 'A1', to: `${sheet.getColumn(sheet.columnCount).letter}1` };
    }
    contributionSheet.getColumn('amount').numFmt = '"KSh" #,##0.00';
    for (const column of ['C', 'D', 'H']) loansSheet.getColumn(column).numFmt = '"KSh" #,##0.00';
    for (const column of ['C', 'D', 'E']) repaymentSheet.getColumn(column).numFmt = '"KSh" #,##0.00';
    summarySheet.getColumn('amount').numFmt = '"KSh" #,##0.00';
    for (const sheet of [membersSheet, contributionSheet, loansSheet, repaymentSheet]) {
      for (const column of sheet.columns) {
        if (column.key === 'registeredAt' || column.key === 'recordedAt' || column.key === 'issuedAt' || column.key === 'dueAt' || column.key === 'paidAt') {
          column.numFmt = 'dd mmm yyyy';
        }
      }
    }
    const data = Buffer.from(await workbook.xlsx.writeBuffer());
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="rayner-live-system-workbook.xlsx"',
      'Cache-Control': 'private, no-store'
    });
    res.send(data);
  } catch (error) { next(error); }
});

router.get('/workbook/source/file', async (req, res, next) => {
  try {
    const workbook = await ContributionWorkbook.findById('source').select('fileName data availableToMembers')
      .then((source) => source || ContributionWorkbook.findById('current').select('fileName data availableToMembers'));
    if (!workbook) return res.status(404).json({ message: 'No imported source workbook has been uploaded.' });
    if (req.member.role !== 'admin' && workbook.availableToMembers === false) {
      return res.status(403).json({ message: 'The uploaded workbook is not currently available to members.' });
    }
    res.set({
      'Content-Type': workbook.fileName.toLowerCase().endsWith('.xls')
        ? 'application/vnd.ms-excel'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${safeFileName(workbook.fileName)}"`,
      'Cache-Control': 'private, no-store'
    });
    res.send(workbook.data);
  } catch (error) { next(error); }
});

router.post('/workbook/source/open-token', async (req, res, next) => {
  try {
    const workbook = await ContributionWorkbook.findById('source').select('availableToMembers')
      .then((source) => source || ContributionWorkbook.findById('current').select('availableToMembers'));
    if (!workbook) return res.status(404).json({ message: 'No imported source workbook has been uploaded.' });
    if (req.member.role !== 'admin' && workbook.availableToMembers === false) {
      return res.status(403).json({ message: 'The uploaded workbook is not currently available to members.' });
    }

    const token = jwt.sign({
      sub: req.member.id,
      sessionVersion: req.member.sessionVersion ?? 0,
      purpose: 'source-workbook-open'
    }, process.env.JWT_SECRET, { expiresIn: '2m' });
    res.json({ token });
  } catch (error) { next(error); }
});

router.patch('/workbook/source/access', requireAdmin, async (req, res, next) => {
  try {
    if (typeof req.body.availableToMembers !== 'boolean') {
      return res.status(400).json({ message: 'Choose whether members can access the uploaded workbook.' });
    }
    const workbook = await ContributionWorkbook.findById('source')
      .then((source) => source || ContributionWorkbook.findById('current'));
    if (!workbook) return res.status(404).json({ message: 'No uploaded workbook exists.' });
    workbook.availableToMembers = req.body.availableToMembers;
    await workbook.save();
    res.json({ availableToMembers: workbook.availableToMembers });
  } catch (error) { next(error); }
});

router.delete('/workbook/source', requireAdmin, async (req, res, next) => {
  try {
    const source = await ContributionWorkbook.findByIdAndDelete('source')
      .then((stored) => stored || ContributionWorkbook.findByIdAndDelete('current'));
    if (!source) return res.status(404).json({ message: 'No uploaded workbook exists.' });
    res.status(204).end();
  } catch (error) { next(error); }
});

router.delete('/workbook/onedrive', requireAdmin, async (req, res, next) => {
  try {
    await ContributionWorkbook.updateOne({ _id: 'source' }, { $unset: { oneDrive: 1 } });
    res.status(204).end();
  } catch (error) { next(error); }
});

router.post('/import', requireAdmin, handleWorkbookUpload, async (req, res, next) => {
  try {
    const file = req.file;
    if (!file || !file.originalname.toLowerCase().endsWith('.xlsx') || file.buffer[0] !== 0x50 || file.buffer[1] !== 0x4b) {
      return res.status(400).json({ message: 'Choose a valid .xlsx workbook.' });
    }
    const excelWorkbook = new ExcelJS.Workbook();
    try {
      await excelWorkbook.xlsx.load(file.buffer);
    } catch {
      return res.status(400).json({ message: 'The uploaded file is not a valid .xlsx workbook.' });
    }
    if (excelWorkbook.worksheets.length === 0) {
      return res.status(400).json({ message: 'The workbook must contain at least one worksheet.' });
    }

    let records;
    try {
      records = JSON.parse(req.body.records || '');
    } catch {
      return res.status(400).json({ message: 'The contribution rows could not be read. Please choose the workbook and map its columns again.' });
    }
    if (!Array.isArray(records) || records.length === 0 || records.length > 10000) {
      return res.status(400).json({ message: 'Import between 1 and 10,000 contribution rows.' });
    }

    let cloudSource = null;
    if (req.body.cloudSource) {
      try {
        cloudSource = JSON.parse(req.body.cloudSource);
      } catch {
        return res.status(400).json({ message: 'The OneDrive source details could not be read. Choose the workbook again.' });
      }
      const mapping = cloudSource?.mapping;
      if (!cloudSource || typeof cloudSource.driveId !== 'string' || !cloudSource.driveId ||
        typeof cloudSource.itemId !== 'string' || !cloudSource.itemId ||
        typeof cloudSource.eTag !== 'string' ||
        typeof mapping?.sheetName !== 'string' || !mapping.sheetName || mapping.sheetName.length > 31 ||
        !validColumnIndex(mapping.memberColumn) || !['email', 'phone', 'name'].includes(mapping.matchBy) ||
        !validColumnIndex(mapping.amountColumn) || !validColumnIndex(mapping.monthColumn) ||
        (mapping.noteColumn !== '' && !validColumnIndex(mapping.noteColumn))) {
        return res.status(400).json({ message: 'The OneDrive workbook mapping is invalid. Choose the workbook and map its columns again.' });
      }
    }

    const members = await Member.find({ role: 'member' }).select('name email phone');
    const memberIndexes = new Map();
    for (const matchBy of ['email', 'phone', 'name']) {
      const index = new Map();
      for (const member of members) {
        const key = normalizeIdentifier(member[matchBy], matchBy);
        if (!key) continue;
        const matches = index.get(key) || [];
        matches.push(member.id);
        index.set(key, matches);
      }
      memberIndexes.set(matchBy, index);
    }

    const issues = [];
    const imported = [];
    const seen = new Set();
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index];
      const row = Number.isSafeInteger(record?.sourceRow) && record.sourceRow >= 2 ? record.sourceRow : index + 2;
      const matchBy = record?.matchBy;
      const identifier = String(record?.identifier || '').trim();
      const month = record?.month;
      const amount = record?.amount;
      const noteValue = record?.note;
      const note = noteValue == null ? '' : typeof noteValue === 'string' ? noteValue.trim() : null;
      if (!['email', 'phone', 'name'].includes(matchBy)) {
        issues.push(`Row ${row}: choose whether the member identifier is an email, phone number, or name.`);
      } else if (!identifier) {
        issues.push(`Row ${row}: member identifier is blank.`);
      }
      if (!validMonth(month)) issues.push(`Row ${row}: month must use YYYY-MM format.`);
      if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > 10000000) {
        issues.push(`Row ${row}: contribution amount must be between 0 and 10,000,000.`);
      }
      if (note === null) issues.push(`Row ${row}: note must be text.`);
      else if (note.length > 180) issues.push(`Row ${row}: note must be 180 characters or fewer.`);
      if (issues.length >= 25) break;
      if (!['email', 'phone', 'name'].includes(matchBy) || !identifier || !validMonth(month) ||
        typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > 10000000 ||
        note === null || note.length > 180) continue;

      const matches = memberIndexes.get(matchBy).get(normalizeIdentifier(identifier, matchBy)) || [];
      if (matches.length === 0) {
        issues.push(`Row ${row}: no member matches "${identifier}".`);
        continue;
      }
      if (matches.length > 1) {
        issues.push(`Row ${row}: "${identifier}" matches more than one member; use a unique email or phone number.`);
        continue;
      }
      const memberId = matches[0];
      const recordKey = `${month}:${memberId}`;
      if (seen.has(recordKey)) {
        issues.push(`Row ${row}: this member has more than one contribution for ${month}.`);
        continue;
      }
      seen.add(recordKey);
      imported.push({
        member: memberId,
        month,
        amount: Math.round(amount * 100) / 100,
        note,
        row
      });
    }

    if (issues.length) {
      return res.status(400).json({
        message: 'No contributions were imported. Fix the workbook rows and try again.',
        issues: issues.slice(0, 25)
      });
    }

    const recordedAt = new Date();
    await MonthlyContribution.bulkWrite(imported.map((record) => ({
      updateOne: {
        filter: { member: record.member, month: record.month },
        update: {
          $set: { amount: record.amount, note: record.note, updatedBy: req.member.id, recordedAt }
        },
        upsert: true
      }
    })));

    const months = [...new Set(imported.map((record) => record.month))].sort();
    const sourceFields = {
      fileName: safeFileName(file.originalname),
      data: file.buffer,
      months,
      importedCount: imported.length,
      uploadedBy: req.member.id,
      uploadedAt: recordedAt
    };
    const sourceUpdate = { $set: sourceFields };
    if (cloudSource) {
      sourceFields.oneDrive = {
        driveId: cloudSource.driveId,
        itemId: cloudSource.itemId,
        eTag: cloudSource.eTag,
        mapping: cloudSource.mapping,
        syncedAt: recordedAt
      };
    } else {
      sourceUpdate.$unset = { oneDrive: 1 };
    }
    const workbook = await ContributionWorkbook.findByIdAndUpdate('source', sourceUpdate, {
      new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true
    })
      .select('fileName months importedCount uploadedAt');

    res.json({
      imported: imported.length,
      months,
      workbook: {
        fileName: workbook.fileName,
        months: workbook.months,
        importedCount: workbook.importedCount,
        uploadedAt: workbook.uploadedAt
      }
    });
  } catch (error) { next(error); }
});

router.post('/entries', requireAdmin, async (req, res, next) => {
  try {
    const { memberId, month, loanId } = req.body;
    const contributionAmount = req.body.contributionAmount === undefined || req.body.contributionAmount === ''
      ? 0
      : Number(req.body.contributionAmount);
    const principalReturned = req.body.principalReturned === undefined || req.body.principalReturned === ''
      ? 0
      : Number(req.body.principalReturned);
    const profitReturned = req.body.profitReturned === undefined || req.body.profitReturned === ''
      ? 0
      : Number(req.body.profitReturned);
    const note = typeof req.body.note === 'string' ? req.body.note.trim() : '';
    const contribution = Math.round(contributionAmount * 100) / 100;
    const principal = Math.round(principalReturned * 100) / 100;
    const profit = Math.round(profitReturned * 100) / 100;
    const repayment = Math.round((principal + profit) * 100) / 100;
    if (!mongoose.isValidObjectId(memberId)) return res.status(400).json({ message: 'Select a valid member.' });
    if (!validMonth(month)) return res.status(400).json({ message: 'Month must use YYYY-MM format.' });
    if (![contribution, principal, profit].every((value) => Number.isFinite(value) && value >= 0 && value <= 10000000)) {
      return res.status(400).json({ message: 'Amounts must be between KSh 0 and KSh 10,000,000.' });
    }
    if (contribution === 0 && repayment === 0) return res.status(400).json({ message: 'Enter a contribution or loan repayment amount.' });
    if ((principal > 0 || profit > 0) && !mongoose.isValidObjectId(loanId)) {
      return res.status(400).json({ message: 'Select a loan for the repayment.' });
    }
    if (note.length > 180) return res.status(400).json({ message: 'Note must be 180 characters or fewer.' });
    const member = await Member.findOne({ _id: memberId, role: 'member' }).select('_id');
    if (!member) return res.status(404).json({ message: 'Member not found.' });
    if (contribution > 0) {
      const currentContribution = await MonthlyContribution.findOne({ member: memberId, month }).select('amount');
      if ((currentContribution?.amount ?? 0) + contribution > 10000000) {
        return res.status(400).json({ message: "The member's total contribution for this month cannot exceed KSh 10,000,000." });
      }
    }

    let updatedLoan = null;
    if (repayment > 0) {
      const loanVersion = await Loan.findOne({
        _id: loanId,
        member: memberId
      }).select('principal profit remainingAmount repayments __v');
      if (!loanVersion || loanVersion.remainingAmount < repayment || loanVersion.repayments.length >= 200) {
        return res.status(400).json({ message: 'The selected loan was not found for this member, is fully repaid, or the repayment exceeds the remaining amount.' });
      }
      const principalReturnedSoFar = loanVersion.repayments.reduce((total, entry) => total + (entry.principalReturned || 0), 0);
      const profitReturnedSoFar = loanVersion.repayments.reduce((total, entry) => total + (entry.profitReturned || 0), 0);
      if (principalReturnedSoFar + principal > loanVersion.principal ||
        profitReturnedSoFar + profit > loanVersion.profit) {
        return res.status(400).json({ message: 'Principal or profit returned cannot exceed the agreed loan amount.' });
      }
      updatedLoan = await Loan.findOneAndUpdate({
        _id: loanId,
        member: memberId,
        __v: loanVersion.__v,
        remainingAmount: { $gte: repayment }
      }, {
        $inc: { amountReturned: repayment, remainingAmount: -repayment, __v: 1 },
        $push: {
          repayments: {
            amount: repayment,
            month,
            principalReturned: principal,
            profitReturned: profit,
            note,
            recordedBy: req.member.id,
            paidAt: new Date(),
            createdAt: new Date()
          }
        }
      }, { new: true, runValidators: true }).populate('member', 'name email');
      if (!updatedLoan) return res.status(409).json({ message: 'This loan changed while recording the repayment. Reload and try again.' });
    }

    let updatedContribution = null;
    if (contribution > 0) {
      updatedContribution = await MonthlyContribution.findOneAndUpdate(
        { member: memberId, month },
        {
          $inc: { amount: contribution },
          $set: { note, updatedBy: req.member.id, recordedAt: new Date() },
          $setOnInsert: { member: memberId, month }
        },
        { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
      );
    }
    res.status(201).json({ contribution: updatedContribution, loan: updatedLoan });
  } catch (error) { next(error); }
});

router.put('/settings', requireAdmin, async (req, res, next) => {
  try {
    const amount = Number(req.body.monthlyContribution);
    if (!Number.isFinite(amount) || amount < 0 || amount > 10000000) {
      return res.status(400).json({ message: 'Monthly contribution must be between KSh 0 and KSh 10,000,000.' });
    }
    const settings = await SystemSetting.findByIdAndUpdate('membership', { monthlyContribution: amount }, {
      new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true
    });
    res.json({ monthlyContribution: settings.monthlyContribution });
  } catch (error) { next(error); }
});

router.get('/history/:year', async (req, res, next) => {
  try {
    const { year } = req.params;
    if (!/^\d{4}$/.test(year) || Number(year) < 1900 || Number(year) > 9999) {
      return res.status(400).json({ message: 'Year must be a four-digit year.' });
    }
    const firstMonth = `${year}-01`;
    const lastMonth = `${year}-12`;
    const match = { month: { $gte: firstMonth, $lte: lastMonth } };
    if (req.member.role !== 'admin') match.member = new mongoose.Types.ObjectId(req.member.id);
    const monthlyTotals = await MonthlyContribution.aggregate([
      { $match: match },
      {
        $group: {
          _id: '$month',
          total: { $sum: '$amount' },
          records: { $sum: 1 }
        }
      }
    ]);
    const totalsByMonth = new Map(monthlyTotals.map((entry) => [entry._id, entry]));
    const months = Array.from({ length: 12 }, (_, index) => {
      const month = `${year}-${String(index + 1).padStart(2, '0')}`;
      const entry = totalsByMonth.get(month);
      return { month, total: entry?.total ?? 0, records: entry?.records ?? 0 };
    });
    res.json({
      year: Number(year),
      months,
      total: months.reduce((sum, entry) => sum + entry.total, 0),
      recordCount: months.reduce((sum, entry) => sum + entry.records, 0)
    });
  } catch (error) { next(error); }
});

router.get('/:month', async (req, res, next) => {
  try {
    const { month } = req.params;
    if (!validMonth(month)) return res.status(400).json({ message: 'Month must use YYYY-MM format.' });
    const settings = await SystemSetting.findById('membership');
    const expectedAmount = settings?.monthlyContribution ?? 150;

    if (req.member.role === 'admin') {
      const [members, payments] = await Promise.all([
        Member.find({ role: 'member' }).select('name email').sort({ name: 1 }),
        MonthlyContribution.find({ month }).select('member amount note recordedAt')
      ]);
      const paymentByMember = new Map(payments.map((payment) => [payment.member.toString(), payment]));
      const rows = members.map((member) => {
        const payment = paymentByMember.get(member.id);
        return {
          memberId: member.id,
          name: member.name,
          email: member.email,
          expectedAmount,
          amount: payment?.amount ?? 0,
          note: payment?.note ?? '',
          recordedAt: payment?.recordedAt ?? null,
          status: (payment?.amount ?? 0) >= expectedAmount ? 'Complete' : (payment?.amount ?? 0) > 0 ? 'Partial' : 'Unpaid'
        };
      });
      return res.json({ month, expectedAmount, rows, totalContributed: rows.reduce((total, row) => total + row.amount, 0) });
    }

    const payment = await MonthlyContribution.findOne({ member: req.member.id, month }).select('amount note recordedAt');
    res.json({
      month,
      expectedAmount,
      contribution: {
        amount: payment?.amount ?? 0,
        note: payment?.note ?? '',
        recordedAt: payment?.recordedAt ?? null,
        status: (payment?.amount ?? 0) >= expectedAmount ? 'Complete' : (payment?.amount ?? 0) > 0 ? 'Partial' : 'Unpaid'
      }
    });
  } catch (error) { next(error); }
});

router.put('/:month/:memberId', requireAdmin, async (req, res, next) => {
  try {
    const { month, memberId } = req.params;
    const amount = Number(req.body.amount);
    const note = req.body.note?.trim() || '';
    if (!validMonth(month)) return res.status(400).json({ message: 'Month must use YYYY-MM format.' });
    if (!Number.isFinite(amount) || amount < 0 || amount > 10000000) return res.status(400).json({ message: 'Contribution amount must be between KSh 0 and KSh 10,000,000.' });
    if (note.length > 180) return res.status(400).json({ message: 'Note must be 180 characters or fewer.' });
    const member = await Member.findOne({ _id: memberId, role: 'member' }).select('_id');
    if (!member) return res.status(404).json({ message: 'Member not found.' });
    const payment = await MonthlyContribution.findOneAndUpdate(
      { member: memberId, month },
      { amount: Math.round(amount * 100) / 100, note, updatedBy: req.member.id, recordedAt: new Date() },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );
    res.json({ contribution: payment });
  } catch (error) { next(error); }
});

module.exports = router;
