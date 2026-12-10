const requiredInProduction = ['JWT_SECRET', 'MONGODB_URI'];

function validateEnv({ requireDatabase = true } = {}) {
  const missing = [];
  if (!process.env.JWT_SECRET) missing.push('JWT_SECRET');
  if (requireDatabase && !process.env.MONGODB_URI) missing.push('MONGODB_URI');
  if (process.env.NODE_ENV === 'production') {
    requiredInProduction.forEach((name) => {
      if (!process.env[name]) missing.push(name);
    });
  }

  if (missing.length) {
    throw new Error(`Missing required environment variable(s): ${[...new Set(missing)].join(', ')}`);
  }
}

module.exports = { validateEnv };
