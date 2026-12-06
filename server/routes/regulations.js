const express = require('express');
const Regulation = require('../models/Regulation');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();
const categories = ['General', 'Membership', 'Contributions', 'Loans', 'Conduct'];

router.use(requireAuth);

function booleanValue(value, fallback) {
  if (value === undefined) return fallback;
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return null;
}

function validateFields({ title, body, category, published }) {
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 100) {
    return 'Title is required and must be 100 characters or fewer.';
  }
  if (typeof body !== 'string' || !body.trim() || body.trim().length > 3000) {
    return 'Regulation text is required and must be 3,000 characters or fewer.';
  }
  if (!categories.includes(category)) return 'Choose a valid regulation category.';
  if (published === null) return 'Publication status must be published or draft.';
  return '';
}

router.get('/', async (req, res, next) => {
  try {
    const filter = req.member.role === 'admin' ? {} : { published: true };
    const regulations = await Regulation.find(filter).populate('author', 'name')
      .sort({ category: 1, updatedAt: -1 });
    res.json({ regulations });
  } catch (error) { next(error); }
});

router.post('/', requireAdmin, async (req, res, next) => {
  try {
    const published = booleanValue(req.body.published, true);
    const category = req.body.category || 'General';
    const message = validateFields({ ...req.body, category, published });
    if (message) return res.status(400).json({ message });
    const regulation = await Regulation.create({
      title: req.body.title,
      body: req.body.body,
      category,
      published,
      publishedAt: published ? new Date() : null,
      author: req.member.id
    });
    res.status(201).json({ regulation: await regulation.populate('author', 'name') });
  } catch (error) { next(error); }
});

router.patch('/:id', requireAdmin, async (req, res, next) => {
  try {
    const regulation = await Regulation.findById(req.params.id);
    if (!regulation) return res.status(404).json({ message: 'Regulation not found.' });
    const published = booleanValue(req.body.published, regulation.published);
    const updates = {
      title: req.body.title ?? regulation.title,
      body: req.body.body ?? regulation.body,
      category: req.body.category ?? regulation.category,
      published
    };
    const message = validateFields(updates);
    if (message) return res.status(400).json({ message });
    const wasPublished = regulation.published;
    regulation.title = updates.title;
    regulation.body = updates.body;
    regulation.category = updates.category;
    regulation.published = published;
    if (published && !wasPublished) regulation.publishedAt = new Date();
    await regulation.save();
    res.json({ regulation: await regulation.populate('author', 'name') });
  } catch (error) { next(error); }
});

router.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    const regulation = await Regulation.findByIdAndDelete(req.params.id);
    if (!regulation) return res.status(404).json({ message: 'Regulation not found.' });
    res.status(204).end();
  } catch (error) { next(error); }
});

module.exports = router;
