'use strict';
// Usage: node scripts/reset-password.js you@example.com "NewPassword123"
// Sets a new password directly in the local database and signs that account out everywhere.
// Run it on the machine (or Render shell) that holds the database. DB_PATH is respected.
const path = require('node:path');
const { openDb } = require('../server/db');
const { hashPassword } = require('../server/auth');

(async () => {
  const [email, password] = process.argv.slice(2);
  if (!email || !password || password.length < 8) {
    console.error('Usage: node scripts/reset-password.js <email> <new password of 8+ characters>');
    process.exit(1);
  }
  const db = openDb(process.env.DB_PATH || path.join(__dirname, '..', 'data', 'studypath.db'));
  const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email.trim().toLowerCase());
  if (!user) {
    console.error('No account with that email. Existing emails:');
    for (const u of db.prepare('SELECT email FROM users').all()) console.error(' -', u.email);
    process.exit(1);
  }
  db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(await hashPassword(password), user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
  console.log('Password updated. Log in with the new password.');
})();
