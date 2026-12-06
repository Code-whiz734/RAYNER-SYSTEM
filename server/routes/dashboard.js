const express = require('express');
const mongoose = require('mongoose');
const Member = require('../models/Member');
const Announcement = require('../models/Announcement');
const MonthlyContribution = require('../models/MonthlyContribution');
const Loan = require('../models/Loan');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

function monthWindow() {
  const months = [];
  const now = new Date();
  for (let offset = 5; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    months.push({
      month,
      label: new Intl.DateTimeFormat('en-KE', { month: 'short' }).format(date)
    });
  }
  return months;
}

async function loadRecentTransactions(memberId) {
  const contributionFilter = memberId ? { member: memberId } : {};
  const loanMatch = memberId ? { member: new mongoose.Types.ObjectId(memberId) } : {};
  const [contributions, repayments] = await Promise.all([
    MonthlyContribution.find(contributionFilter)
      .sort({ recordedAt: -1 })
      .limit(8)
      .populate('member', 'name')
      .lean(),
    Loan.aggregate([
      { $match: loanMatch },
      { $unwind: '$repayments' },
      { $set: { repaymentDate: { $ifNull: ['$repayments.paidAt', '$repayments.createdAt'] } } },
      { $sort: { repaymentDate: -1 } },
      { $limit: 8 },
      {
        $lookup: {
          from: Member.collection.name,
          localField: 'member',
          foreignField: '_id',
          as: 'borrower'
        }
      },
      { $unwind: { path: '$borrower', preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: '$repayments._id',
          amount: '$repayments.amount',
          createdAt: '$repaymentDate',
          month: '$repayments.month',
          note: '$repayments.note',
          memberName: '$borrower.name',
          purpose: '$purpose'
        }
      }
    ])
  ]);
  return [
    ...contributions.map((record) => ({
      id: record._id,
      type: 'Contribution',
      description: record.note || `Contribution for ${record.month}`,
      memberName: record.member?.name || 'Former member',
      amount: record.amount,
      createdAt: record.recordedAt
    })),
    ...repayments.map((repayment) => ({
      id: repayment._id,
      type: 'Loan repayment',
      description: repayment.note || repayment.purpose || 'Loan repayment',
      memberName: repayment.memberName || 'Former member',
      amount: repayment.amount,
      createdAt: repayment.createdAt
    }))
  ].sort((left, right) => new Date(right.createdAt) - new Date(left.createdAt)).slice(0, 8);
}

async function adminDashboard() {
  const months = monthWindow();
  const monthKeys = months.map(({ month }) => month);
  const currentMonth = monthKeys[monthKeys.length - 1];
  const [memberCount, allContributionTotals, monthlyContributionTotals, loanTotals, repaymentTotals, contributionTrend, repaymentTrend, loanDistribution, recentMembers, recentTransactions, announcements, announcementCount] = await Promise.all([
    Member.countDocuments({ role: 'member' }),
    MonthlyContribution.aggregate([{ $group: { _id: null, total: { $sum: '$amount' } } }]),
    MonthlyContribution.aggregate([
      { $match: { month: currentMonth } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]),
    Loan.aggregate([{
      $group: {
        _id: null,
        count: { $sum: 1 },
        principal: { $sum: '$principal' },
        outstanding: { $sum: '$remainingAmount' }
      }
    }]),
    Loan.aggregate([
      { $unwind: '$repayments' },
      {
        $group: {
          _id: null,
          total: { $sum: '$repayments.amount' },
          principal: { $sum: { $ifNull: ['$repayments.principalReturned', 0] } },
          profit: { $sum: { $ifNull: ['$repayments.profitReturned', 0] } }
        }
      }
    ]),
    MonthlyContribution.aggregate([
      { $match: { month: { $in: monthKeys } } },
      { $group: { _id: '$month', total: { $sum: '$amount' } } }
    ]),
    Loan.aggregate([
      { $unwind: '$repayments' },
      {
        $project: {
          month: {
            $ifNull: [
              '$repayments.month',
              { $dateToString: { format: '%Y-%m', date: { $ifNull: ['$repayments.paidAt', '$repayments.createdAt'] } } }
            ]
          },
          amount: '$repayments.amount',
          principal: { $ifNull: ['$repayments.principalReturned', 0] },
          profit: { $ifNull: ['$repayments.profitReturned', 0] }
        }
      },
      { $match: { month: { $in: monthKeys } } },
      {
        $group: {
          _id: '$month',
          total: { $sum: '$amount' },
          principal: { $sum: '$principal' },
          profit: { $sum: '$profit' }
        }
      }
    ]),
    Loan.aggregate([
      {
        $group: {
          _id: '$member',
          principal: { $sum: '$principal' },
          outstanding: { $sum: '$remainingAmount' },
          count: { $sum: 1 }
        }
      },
      { $sort: { outstanding: -1, principal: -1 } },
      { $limit: 6 },
      {
        $lookup: {
          from: Member.collection.name,
          localField: '_id',
          foreignField: '_id',
          as: 'borrower'
        }
      },
      { $unwind: { path: '$borrower', preserveNullAndEmptyArrays: true } },
      { $project: { name: { $ifNull: ['$borrower.name', 'Former member'] }, principal: 1, outstanding: 1, count: 1 } }
    ]),
    Member.find({ role: 'member' }).select('name email createdAt').sort({ createdAt: -1 }).limit(5).lean(),
    loadRecentTransactions(),
    Announcement.find({ published: { $ne: false } }).sort({ important: -1, createdAt: -1 }).limit(4).populate('author', 'name').lean(),
    Announcement.countDocuments({ published: { $ne: false } })
  ]);

  const contributionByMonth = new Map(contributionTrend.map((record) => [record._id, record.total]));
  const repaymentByMonth = new Map(repaymentTrend.map((record) => [record._id, record]));
  const totals = loanTotals[0] || {};
  const repayments = repaymentTotals[0] || {};
  return {
    role: 'admin',
    summary: {
      memberCount,
      totalContributions: allContributionTotals[0]?.total || 0,
      totalMonthlyContributions: monthlyContributionTotals[0]?.total || 0,
      totalLoansIssued: totals.principal || 0,
      loanCount: totals.count || 0,
      totalRepaymentsReceived: repayments.total || 0,
      totalPrincipalRecovered: repayments.principal || 0,
      totalProfitsGenerated: repayments.profit || 0,
      outstandingLoanBalance: totals.outstanding || 0,
      announcementCount
    },
    charts: {
      months: months.map(({ month, label }) => {
        const repayment = repaymentByMonth.get(month) || {};
        return {
          month,
          label,
          contributions: contributionByMonth.get(month) || 0,
          repayments: repayment.total || 0,
          principalRecovered: repayment.principal || 0,
          profits: repayment.profit || 0
        };
      }),
      loanDistribution: loanDistribution.map(({ name, principal, outstanding, count }) => ({ name, principal, outstanding, count }))
    },
    recentTransactions,
    recentMembers,
    announcements
  };
}

async function memberDashboard(memberId) {
  const [member, contributions, loans, recentTransactions, announcements] = await Promise.all([
    Member.findById(memberId).select('name email balance createdAt'),
    MonthlyContribution.aggregate([
      { $match: { member: new mongoose.Types.ObjectId(memberId) } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]),
    Loan.find({ member: memberId }).select('principal amountReturned remainingAmount'),
    loadRecentTransactions(memberId),
    Announcement.find({ published: { $ne: false } }).sort({ important: -1, createdAt: -1 }).limit(4).populate('author', 'name').lean()
  ]);
  const summary = loans.reduce((totals, loan) => ({
    totalLoansTaken: totals.totalLoansTaken + loan.principal,
    totalRepaymentsMade: totals.totalRepaymentsMade + loan.amountReturned,
    outstandingLoanBalance: totals.outstandingLoanBalance + loan.remainingAmount
  }), { totalLoansTaken: 0, totalRepaymentsMade: 0, outstandingLoanBalance: 0 });
  return {
    role: 'member',
    summary: {
      balance: member.balance,
      joinedAt: member.createdAt,
      totalContributions: contributions[0]?.total || 0,
      ...summary
    },
    recentTransactions,
    announcements
  };
}

router.get('/', async (req, res, next) => {
  try {
    const data = req.member.role === 'admin'
      ? await adminDashboard()
      : await memberDashboard(req.member.id);
    res.json(data);
  } catch (error) { next(error); }
});

module.exports = router;
