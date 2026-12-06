const express = require('express');
const Announcement = require('../models/Announcement');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();
const categories = ['General', 'Finance', 'Events'];
router.use(requireAuth);

function booleanValue(value, fallback) {
  if (value === undefined) return fallback;
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return null;
}

function validateFields({ title, body, category, published, important }) {
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 100) {
    return 'Title is required and must be 100 characters or fewer.';
  }
  if (typeof body !== 'string' || !body.trim() || body.trim().length > 1200) {
    return 'Message is required and must be 1,200 characters or fewer.';
  }
  if (!categories.includes(category)) return 'Choose a valid announcement category.';
  if (published === null || important === null) return 'Publication and importance must be valid boolean values.';
  return '';
}

router.get('/', async (req, res, next) => {
  try {
    const filter = req.member.role === 'admin' ? {} : { published: { $ne: false } };
    const announcements = await Announcement.find(filter).populate('author', 'name')
      .sort({ important: -1, createdAt: -1 });
    res.json({ announcements });
  } catch (error) { next(error); }
});

router.post('/', requireAdmin, async (req, res, next) => {
  try {
    const published = booleanValue(req.body.published, true);
    const important = booleanValue(req.body.important, false);
    const category = req.body.category || 'General';
    const message = validateFields({ ...req.body, category, published, important });
    if (message) return res.status(400).json({ message });
    const announcement = await Announcement.create({
      title: req.body.title,
      body: req.body.body,
      category,
      published,
      important,
      publishedAt: published ? new Date() : null,
      author: req.member.id
    });
    res.status(201).json({ announcement: await announcement.populate('author', 'name') });
  } catch (error) { next(error); }
});

router.patch('/:id', requireAdmin, async (req, res, next) => {
  try {
    const announcement = await Announcement.findById(req.params.id);
    if (!announcement) return res.status(404).json({ message: 'Announcement not found.' });
    const updates = {
      title: req.body.title ?? announcement.title,
      body: req.body.body ?? announcement.body,
      category: req.body.category ?? announcement.category,
      published: booleanValue(req.body.published, announcement.published !== false),
      important: booleanValue(req.body.important, announcement.important || false)
    };
    const message = validateFields(updates);
    if (message) return res.status(400).json({ message });
    const wasPublished = announcement.published !== false;
    announcement.title = updates.title;
    announcement.body = updates.body;
    announcement.category = updates.category;
    announcement.published = updates.published;
    announcement.important = updates.important;
    if (updates.published && !wasPublished) announcement.publishedAt = new Date();
    await announcement.save();
    res.json({ announcement: await announcement.populate('author', 'name') });
  } catch (error) { next(error); }
});

router.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    const result = await Announcement.findByIdAndDelete(req.params.id);
    if (!result) return res.status(404).json({ message: 'Announcement not found.' });
    res.status(204).end();
  } catch (error) { next(error); }
});

module.exports = router;
