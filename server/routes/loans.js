const express = require('express');
const mongoose = require('mongoose');
const Loan = require('../models/Loan');
const Member = require('../models/Member');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

function amount(value, fallback) {
  const parsed = Number(value ?? fallback);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : NaN;
}

function validMonth(month) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month || '');
}

function dateValue(value, fallback = null) {
  if (value === undefined) return fallback;
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : NaN;
}

function responseLoan(loan) {
  const result = loan.toObject();
  result.totalDue = Math.round((loan.principal + loan.profit) * 100) / 100;
  result.status = loan.remainingAmount <= 0
    ? 'completed'
    : loan.dueAt && loan.dueAt < new Date(new Date().toISOString().slice(0, 10))
      ? 'overdue'
      : 'active';
  return result;
}

router.get('/', async (req, res, next) => {
  try {
    const filter = req.member.role === 'admin' ? {} : { member: req.member.id };
    const loans = await Loan.find(filter)
      .populate('member', 'name email')
      .populate('repayments.recordedBy', 'name')
      .sort({ createdAt: -1 });
    res.json({ loans: loans.map(responseLoan) });
  } catch (error) { next(error); }
});

router.post('/', requireAdmin, async (req, res, next) => {
  try {
    const { memberId } = req.body;
    const principal = amount(req.body.principal);
    const profit = amount(req.body.profit, 0);
    const purpose = req.body.purpose?.trim() || '';
    const issuedAt = dateValue(req.body.issuedAt, new Date());
    const dueAt = dateValue(req.body.dueAt);
    if (!mongoose.isValidObjectId(memberId) || !Number.isFinite(principal) || principal <= 0 || !Number.isFinite(profit) || profit < 0) {
      return res.status(400).json({ message: 'Select a member and enter a positive loan amount and non-negative profit.' });
    }
    if (!(issuedAt instanceof Date) || Number.isNaN(issuedAt.getTime()) ||
      (dueAt !== null && (!(dueAt instanceof Date) || Number.isNaN(dueAt.getTime()))) ||
      (dueAt && dueAt < issuedAt)) {
      return res.status(400).json({ message: 'Enter valid issuance and repayment dates; the deadline cannot precede issuance.' });
    }
    if (purpose.length > 180) return res.status(400).json({ message: 'Loan note must be 180 characters or fewer.' });
    const member = await Member.findOne({ _id: memberId, role: 'member' }).select('_id');
    if (!member) return res.status(404).json({ message: 'Member not found.' });
    const loan = await Loan.create({
      member: memberId,
      principal,
      profit,
      issuedAt,
      dueAt,
      amountReturned: 0,
      remainingAmount: Math.round((principal + profit) * 100) / 100,
      purpose
    });
    res.status(201).json({ loan: responseLoan(await loan.populate('member', 'name email')) });
  } catch (error) { next(error); }
});

router.post('/:id/repayments', requireAdmin, async (req, res, next) => {
  try {
    const splitRepayment = req.body.principalReturned !== undefined || req.body.profitReturned !== undefined;
    const principalReturned = splitRepayment ? amount(req.body.principalReturned, 0) : null;
    const profitReturned = splitRepayment ? amount(req.body.profitReturned, 0) : null;
    const payment = splitRepayment
      ? Math.round((principalReturned + profitReturned) * 100) / 100
      : amount(req.body.amount);
    const month = req.body.month ?? null;
    const note = req.body.note?.trim() || '';
    const paidAt = dateValue(req.body.paidAt, new Date());
    if (splitRepayment && (!Number.isFinite(principalReturned) || principalReturned < 0 ||
      !Number.isFinite(profitReturned) || profitReturned < 0 || !validMonth(month))) {
      return res.status(400).json({ message: 'Enter a valid month and non-negative principal and profit returned.' });
    }
    if (!Number.isFinite(payment) || payment <= 0) return res.status(400).json({ message: 'Repayment must be greater than KSh 0.' });
    if (!(paidAt instanceof Date) || Number.isNaN(paidAt.getTime())) return res.status(400).json({ message: 'Enter a valid repayment date.' });
    if (note.length > 180) return res.status(400).json({ message: 'Repayment note must be 180 characters or fewer.' });
    const repayment = {
      amount: payment,
      note,
      recordedBy: req.member.id,
      paidAt,
      createdAt: new Date()
    };
    if (splitRepayment) Object.assign(repayment, { month, principalReturned, profitReturned });
    const loanVersion = await Loan.findById(req.params.id).select('principal profit amountReturned remainingAmount repayments __v');
    if (!loanVersion || loanVersion.remainingAmount < payment || loanVersion.repayments.length >= 200) {
      return res.status(400).json({ message: 'Loan not found, already fully repaid, or repayment exceeds the remaining amount.' });
    }
    if (splitRepayment) {
      const principalReturnedSoFar = loanVersion.repayments.reduce((total, entry) => total + (entry.principalReturned || 0), 0);
      const profitReturnedSoFar = loanVersion.repayments.reduce((total, entry) => total + (entry.profitReturned || 0), 0);
      if (principalReturnedSoFar + principalReturned > loanVersion.principal ||
        profitReturnedSoFar + profitReturned > loanVersion.profit) {
        return res.status(400).json({ message: 'Principal or profit returned cannot exceed the agreed loan amount.' });
      }
    }
    const loan = await Loan.findOneAndUpdate(
      { _id: req.params.id, __v: loanVersion.__v, remainingAmount: { $gte: payment } },
      {
        $inc: { amountReturned: payment, remainingAmount: -payment, __v: 1 },
        $push: { repayments: repayment }
      },
      { new: true, runValidators: true }
    ).populate('member', 'name email').populate('repayments.recordedBy', 'name');
    if (!loan) return res.status(409).json({ message: 'This loan changed while recording the repayment. Reload and try again.' });
    res.json({ loan: responseLoan(loan) });
  } catch (error) { next(error); }
});

router.patch('/:id', requireAdmin, async (req, res, next) => {
  try {
    const loan = await Loan.findById(req.params.id);
    if (!loan) return res.status(404).json({ message: 'Loan not found.' });
    const principal = amount(req.body.principal, loan.principal);
    const profit = amount(req.body.profit, loan.profit);
    const purpose = req.body.purpose === undefined ? loan.purpose : req.body.purpose.trim();
    const issuedAt = dateValue(req.body.issuedAt, loan.issuedAt || loan.createdAt);
    const dueAt = dateValue(req.body.dueAt, loan.dueAt);
    if (!Number.isFinite(principal) || principal <= 0 || !Number.isFinite(profit) || profit < 0) {
      return res.status(400).json({ message: 'Loan amount must be positive and profit cannot be negative.' });
    }
    if (principal + profit < loan.amountReturned) return res.status(400).json({ message: 'Total due cannot be less than the amount already returned.' });
    const principalReturned = loan.repayments.reduce((total, repayment) => total + (repayment.principalReturned || 0), 0);
    const profitReturned = loan.repayments.reduce((total, repayment) => total + (repayment.profitReturned || 0), 0);
    if (principal < principalReturned || profit < profitReturned) {
      return res.status(400).json({ message: 'Loan terms cannot be reduced below principal or profit already returned.' });
    }
    if (!(issuedAt instanceof Date) || Number.isNaN(issuedAt.getTime()) ||
      (dueAt !== null && (!(dueAt instanceof Date) || Number.isNaN(dueAt.getTime()))) ||
      (dueAt && dueAt < issuedAt)) {
      return res.status(400).json({ message: 'Enter valid issuance and repayment dates; the deadline cannot precede issuance.' });
    }
    if (purpose.length > 180) return res.status(400).json({ message: 'Loan note must be 180 characters or fewer.' });
    loan.principal = principal;
    loan.profit = profit;
    loan.issuedAt = issuedAt;
    loan.dueAt = dueAt;
    loan.purpose = purpose;
    loan.remainingAmount = Math.round((principal + profit - loan.amountReturned) * 100) / 100;
    await loan.save();
    res.json({ loan: responseLoan(await loan.populate('member', 'name email')) });
  } catch (error) { next(error); }
});

router.patch('/:id/repayments/:repaymentId', requireAdmin, async (req, res, next) => {
  try {
    const loan = await Loan.findById(req.params.id);
    if (!loan) return res.status(404).json({ message: 'Loan not found.' });
    const repayment = loan.repayments.id(req.params.repaymentId);
    if (!repayment) return res.status(404).json({ message: 'Repayment not found.' });

    const splitRepayment = req.body.principalReturned !== undefined || req.body.profitReturned !== undefined;
    const month = req.body.month ?? repayment.month;
    const note = req.body.note === undefined ? repayment.note : req.body.note.trim();
    const paidAt = dateValue(req.body.paidAt, repayment.paidAt || repayment.createdAt);
    const principalReturned = splitRepayment ? amount(req.body.principalReturned, 0) : null;
    const profitReturned = splitRepayment ? amount(req.body.profitReturned, 0) : null;
    const payment = splitRepayment
      ? Math.round((principalReturned + profitReturned) * 100) / 100
      : amount(req.body.amount, repayment.amount);
    const wasSplit = repayment.principalReturned != null || repayment.profitReturned != null;

    if ((month !== null && !validMonth(month)) || (splitRepayment && !month)) {
      return res.status(400).json({ message: 'Enter a valid repayment month.' });
    }
    if (splitRepayment && (!Number.isFinite(principalReturned) || principalReturned < 0 ||
      !Number.isFinite(profitReturned) || profitReturned < 0)) {
      return res.status(400).json({ message: 'Enter non-negative principal and profit amounts.' });
    }
    if (wasSplit && !splitRepayment) return res.status(400).json({ message: 'Edit principal and profit separately for this repayment.' });
    if (!Number.isFinite(payment) || payment <= 0 || payment > 10000000) {
      return res.status(400).json({ message: 'Repayment must be between KSh 0.01 and KSh 10,000,000.' });
    }
    if (!(paidAt instanceof Date) || Number.isNaN(paidAt.getTime())) return res.status(400).json({ message: 'Enter a valid repayment date.' });
    if (note.length > 180) return res.status(400).json({ message: 'Repayment note must be 180 characters or fewer.' });
    const totalDue = loan.principal + loan.profit;
    const adjustedTotalReturned = Math.round((loan.amountReturned - repayment.amount + payment) * 100) / 100;
    if (adjustedTotalReturned > totalDue) return res.status(400).json({ message: 'Repayment cannot exceed the remaining loan balance.' });
    if (splitRepayment) {
      const otherRepayments = loan.repayments.filter((entry) => entry.id !== repayment.id);
      const principalReturnedElsewhere = otherRepayments.reduce((total, entry) => total + (entry.principalReturned || 0), 0);
      const profitReturnedElsewhere = otherRepayments.reduce((total, entry) => total + (entry.profitReturned || 0), 0);
      if (principalReturnedElsewhere + principalReturned > loan.principal ||
        profitReturnedElsewhere + profitReturned > loan.profit) {
        return res.status(400).json({ message: 'Principal or profit returned cannot exceed the agreed loan amount.' });
      }
    }

    repayment.amount = payment;
    repayment.month = month || null;
    repayment.note = note;
    repayment.paidAt = paidAt;
    if (splitRepayment) {
      repayment.principalReturned = principalReturned;
      repayment.profitReturned = profitReturned;
    }
    loan.amountReturned = adjustedTotalReturned;
    loan.remainingAmount = Math.round((totalDue - adjustedTotalReturned) * 100) / 100;
    await loan.save();
    res.json({ loan: responseLoan(await loan.populate('member', 'name email')) });
  } catch (error) {
    if (error.name === 'VersionError') return res.status(409).json({ message: 'This loan changed while you were editing it. Reload and try again.' });
    next(error);
  }
});

router.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    const loan = await Loan.findOneAndDelete({ _id: req.params.id, 'repayments.0': { $exists: false } });
    if (!loan) {
      if (!await Loan.exists({ _id: req.params.id })) return res.status(404).json({ message: 'Loan not found.' });
      return res.status(409).json({ message: 'Loans with repayment history cannot be deleted.' });
    }
    res.status(204).end();
  } catch (error) { next(error); }
});

module.exports = router;
