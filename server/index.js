require('dotenv').config();
const app = require('./app');
const { connectDatabase } = require('./config/database');
const { promoteFirstMemberIfNeeded } = require('./services/firstAdmin');

const port = process.env.PORT || 4000;

async function start() {
  try {
    await connectDatabase();
    const firstAdminId = await promoteFirstMemberIfNeeded();
    if (firstAdminId) console.log(`First administrator ensured: ${firstAdminId}`);
    app.listen(port, () => {
      console.log(`Membership API listening on http://localhost:${port}`);
    });
  } catch (error) {
    console.error('Could not start the membership API:', error.message);
    process.exit(1);
  }
}

start();
