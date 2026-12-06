const jwt = require('jsonwebtoken');
const Member = require('../models/Member');

async function requireAuth(req, res, next) {
  const token = req.cookies?.membership_session;
  if (!token) return res.status(401).json({ message: 'Please sign in to continue.' });

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const member = await Member.findById(payload.sub).select('-password -ledger');
    if (!member) return res.status(401).json({ message: 'Your session is no longer valid.' });
    if (member.active === false) return res.status(401).json({ message: 'This account is inactive. Contact an administrator.' });
    if ((payload.sessionVersion ?? 0) !== (member.sessionVersion ?? 0)) {
      return res.status(401).json({ message: 'Your session is no longer valid. Please sign in again.' });
    }
    req.member = member;
    next();
  } catch {
    return res.status(401).json({ message: 'Your session has expired. Please sign in again.' });
  }
}

function requireAdmin(req, res, next) {
  if (req.member?.role !== 'admin') return res.status(403).json({ message: 'Administrator access is required.' });
  next();
}

module.exports = { requireAuth, requireAdmin };
