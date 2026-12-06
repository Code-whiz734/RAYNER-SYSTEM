require('dotenv').config();
const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const mongoose = require('mongoose');
const { promoteFirstMemberIfNeeded } = require('./services/firstAdmin');

const app = express();
const port = process.env.PORT || 4000;

if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET must be set in server/.env');
if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI must be set in server/.env');

app.disable('x-powered-by');
app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173', credentials: true }));
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/dashboard', require('./routes/dashboard'));
app.use('/api/members', require('./routes/members'));
app.use('/api/announcements', require('./routes/announcements'));
app.use('/api/regulations', require('./routes/regulations'));
app.use('/api/chat', require('./routes/chat'));
app.use('/api/contributions', require('./routes/contributions'));
app.use('/api/loans', require('./routes/loans'));

app.use((error, req, res, next) => {
  if (error.code === 11000) return res.status(409).json({ message: 'An account with that email already exists.' });
  if (error.name === 'ValidationError') return res.status(400).json({ message: 'Please check the submitted information.' });
  console.error(error);
  res.status(500).json({ message: 'Something went wrong. Please try again.' });
});

mongoose.connect(process.env.MONGODB_URI)
  .then(async () => {
    const firstAdminId = await promoteFirstMemberIfNeeded();
    if (firstAdminId) console.log(`First administrator ensured: ${firstAdminId}`);
    app.listen(port, () => console.log(`Membership API listening on http://localhost:${port}`));
  })
  .catch((error) => {
    console.error('Could not connect to MongoDB:', error.message);
    process.exit(1);
  });
