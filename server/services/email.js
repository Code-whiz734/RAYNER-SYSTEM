const nodemailer = require('nodemailer');

function getSmtpConfig() {
  const host = process.env.SMTP_HOST?.trim();
  const from = process.env.SMTP_FROM?.trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER?.trim();
  const password = process.env.SMTP_PASSWORD;
  if (!host || !from || !Number.isInteger(port) || port < 1 || port > 65535 || Boolean(user) !== Boolean(password)) {
    return null;
  }
  return {
    host,
    port,
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE.toLowerCase() === 'true' : port === 465,
    from,
    auth: user ? { user, pass: password } : undefined
  };
}

function isPasswordResetEmailConfigured() {
  return Boolean(getSmtpConfig());
}

async function sendPasswordResetEmail(email, resetUrl) {
  const config = getSmtpConfig();
  if (!config) throw new Error('SMTP password reset email settings are incomplete.');
  const { from, ...transportOptions } = config;
  const transporter = nodemailer.createTransport(transportOptions);
  await transporter.sendMail({
    from,
    to: email,
    subject: 'Reset your Rayner password',
    text: `We received a request to reset the password for your Rayner account.\n\nUse this link within 15 minutes:\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`
  });
}

module.exports = { isPasswordResetEmailConfigured, sendPasswordResetEmail };
