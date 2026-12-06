function normalizePhone(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const compact = trimmed.replace(/[\s()-]/g, '');
  if (/^0\d{9}$/.test(compact)) return `+254${compact.slice(1)}`;
  if (/^254\d{9}$/.test(compact)) return `+${compact}`;
  if (/^\+[1-9]\d{7,14}$/.test(compact)) return compact;
  return null;
}

function normalizeProfilePicture(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > 1500000) return undefined;
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return undefined;
  return value;
}

function validEmail(value) {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

module.exports = { normalizePhone, normalizeProfilePicture, validEmail };
