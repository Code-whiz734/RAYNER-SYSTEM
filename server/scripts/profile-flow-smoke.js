const mongoose = require('mongoose');
const Member = require('../models/Member');

const base = 'http://127.0.0.1:5173/api';
const suffix = Date.now();
const initialEmail = `profile-flow-${suffix}@example.invalid`;
const updatedEmail = `profile-flow-updated-${suffix}@example.invalid`;
const initialPassword = 'ProfileFlowPass-2026!Strong';
const nextPassword = 'ProfileFlowNext-2026!Strong';

async function call(path, method = 'GET', body, cookie) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  return {
    status: response.status,
    data: await response.json().catch(() => ({})),
    cookie: response.headers.get('set-cookie')?.split(';')[0]
  };
}

async function run() {
  try {
    const challenge = await call('/auth/human-challenge');
    const numbers = challenge.data.question?.match(/(\d+)\s*\+\s*(\d+)/);
    if (!numbers) throw new Error('Human challenge format was unexpected.');
    const registration = await call('/auth/register', 'POST', {
      name: 'Profile Flow Test',
      phone: '0712345678',
      email: initialEmail,
      password: initialPassword,
      humanChallengeId: challenge.data.id,
      humanAnswer: Number(numbers[1]) + Number(numbers[2]),
      profilePicture: 'data:image/jpeg;base64,YWJj'
    });
    if (registration.status !== 201) throw new Error(`Registration failed: ${JSON.stringify(registration.data)}`);
    if (registration.data.member.phone !== '+254712345678' || !registration.data.member.profilePicture) {
      throw new Error('Registration did not persist phone or profile photo.');
    }

    const profile = await call('/auth/profile', 'PATCH', {
      name: 'Updated Flow Test',
      phone: '+254711222333',
      email: updatedEmail
    }, registration.cookie);
    if (profile.status !== 200 || profile.data.member.name !== 'Updated Flow Test' || profile.data.member.phone !== '+254711222333') {
      throw new Error(`Profile update failed: ${JSON.stringify(profile.data)}`);
    }

    const rejected = await call('/auth/password', 'PATCH', {
      currentPassword: 'wrong-password', newPassword: nextPassword
    }, registration.cookie);
    if (rejected.status !== 401) throw new Error('Incorrect current password was not rejected.');

    const changed = await call('/auth/password', 'PATCH', {
      currentPassword: initialPassword, newPassword: nextPassword
    }, registration.cookie);
    if (changed.status !== 204) throw new Error(`Password change failed: ${changed.status}`);
    const login = await call('/auth/login', 'POST', { email: updatedEmail, password: nextPassword });
    if (login.status !== 200) throw new Error('New password did not authenticate.');
    console.log('Registration challenge, phone/photo persistence, profile update, and password rotation passed.');
  } finally {
    await mongoose.connect('mongodb://127.0.0.1:27017/membership');
    await Member.deleteMany({ email: { $in: [initialEmail, updatedEmail] } });
    await mongoose.disconnect();
    console.log('Temporary profile-flow account cleaned.');
  }
}

run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
