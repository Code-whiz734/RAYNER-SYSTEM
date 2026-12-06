const express = require('express');
const { rateLimit } = require('express-rate-limit');
const mongoose = require('mongoose');
const Member = require('../models/Member');
const ChatMessage = require('../models/ChatMessage');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
const messageLimit = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false });
router.use(requireAuth);

function isBase64(value, bytes) {
  if (typeof value !== 'string') return false;
  const decoded = Buffer.from(value, 'base64');
  return decoded.length === bytes && decoded.toString('base64') === value;
}

function validVault(vault) {
  return vault && vault.version === 1 && isBase64(vault.salt, 16) && isBase64(vault.nonce, 24)
    && typeof vault.ciphertext === 'string' && Buffer.from(vault.ciphertext, 'base64').length >= 100
    && Buffer.from(vault.ciphertext, 'base64').length <= 4096;
}

router.get('/identity', async (req, res, next) => {
  try {
    const member = await Member.findById(req.member.id).select('+chatPublicKey +chatSignPublicKey +chatVault');
    res.json({
      memberId: req.member.id,
      publicKey: member.chatPublicKey || null,
      signPublicKey: member.chatSignPublicKey || null,
      vault: member.chatVault || null
    });
  } catch (error) { next(error); }
});

router.put('/identity', async (req, res, next) => {
  try {
    const { publicKey, signPublicKey, vault } = req.body;
    if (!isBase64(publicKey, 32) || !isBase64(signPublicKey, 32) || !validVault(vault)) {
      return res.status(400).json({ message: 'The encrypted chat identity is invalid.' });
    }
    const member = await Member.findById(req.member.id).select('+chatPublicKey +chatSignPublicKey +chatVault');
    if (member.chatPublicKey && (member.chatPublicKey !== publicKey || member.chatSignPublicKey !== signPublicKey)) {
      return res.status(409).json({ message: 'This account already has a chat identity. Restore its matching encrypted recovery file.' });
    }
    member.chatPublicKey = publicKey;
    member.chatSignPublicKey = signPublicKey;
    member.chatVault = vault;
    await member.save();
    res.json({ ok: true });
  } catch (error) { next(error); }
});

router.get('/participants', async (req, res, next) => {
  try {
    const participants = await Member.find({ role: { $in: ['member', 'admin'] } })
      .select('name +chatPublicKey +chatSignPublicKey')
      .sort({ name: 1 });
    res.json({ participants: participants.map((participant) => ({
      id: participant.id,
      name: participant.name,
      publicKey: participant.chatPublicKey || null,
      signPublicKey: participant.chatSignPublicKey || null
    })) });
  } catch (error) { next(error); }
});

router.get('/messages', async (req, res, next) => {
  try {
    const messages = await ChatMessage.find({ 'keyShares.recipient': req.member.id })
      .sort({ createdAt: -1 })
      .limit(100)
      .populate('sender', 'name +chatSignPublicKey');
    res.json({ messages: messages.reverse().map((message) => {
      const share = message.keyShares.find((item) => item.recipient.equals(req.member.id));
      return {
        id: message.id,
        senderId: message.sender?._id?.toString(),
        senderName: message.sender?.name || 'Former member',
        senderSignPublicKey: message.sender?.chatSignPublicKey || null,
        ciphertext: message.ciphertext,
        nonce: message.nonce,
        signature: message.signature,
        wrappedKey: share?.wrappedKey || null,
        createdAt: message.createdAt
      };
    }) });
  } catch (error) { next(error); }
});

router.post('/messages', messageLimit, async (req, res, next) => {
  try {
    const { senderId, ciphertext, nonce, signature, keyShares } = req.body;
    if (senderId !== req.member.id || typeof ciphertext !== 'string' || Buffer.from(ciphertext, 'base64').length < 16 || Buffer.from(ciphertext, 'base64').length > 9000
      || !isBase64(nonce, 24) || !isBase64(signature, 64) || !Array.isArray(keyShares) || keyShares.length < 1 || keyShares.length > 250) {
      return res.status(400).json({ message: 'The encrypted message is invalid or too large.' });
    }
    const recipientIds = keyShares.map((share) => share?.recipientId);
    if (new Set(recipientIds).size !== recipientIds.length || !recipientIds.includes(req.member.id)
      || recipientIds.some((id) => !mongoose.isValidObjectId(id))) {
      return res.status(400).json({ message: 'The message must include one encrypted key for each recipient.' });
    }
    if (keyShares.some((share) => !isBase64(share.wrappedKey, 80))) {
      return res.status(400).json({ message: 'A recipient key could not be validated.' });
    }

    const activeParticipants = await Member.find({
      role: { $in: ['member', 'admin'] },
      chatPublicKey: { $type: 'string' }
    }).select('_id');
    const eligibleIds = new Set(activeParticipants.map((participant) => participant.id));
    if (recipientIds.some((id) => !eligibleIds.has(id)) || activeParticipants.some((participant) => !recipientIds.includes(participant.id))) {
      return res.status(409).json({ message: 'The encrypted roster changed. Refresh chat and try again.' });
    }
    const message = await ChatMessage.create({
      sender: req.member.id,
      ciphertext,
      nonce,
      signature,
      keyShares: keyShares.map((share) => ({ recipient: share.recipientId, wrappedKey: share.wrappedKey }))
    });
    res.status(201).json({ id: message.id, createdAt: message.createdAt });
  } catch (error) { next(error); }
});

module.exports = router;
