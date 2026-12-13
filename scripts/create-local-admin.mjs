import { createDatabase } from './src/db.js';
import { hashPassword } from './src/security/hashing.js';

const username = 'admin';
const email = 'admin@syncspace.test';
const password = 'admin';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required to create the local admin.');
}

const db = createDatabase(process.env.DATABASE_URL);
try {
  const account = await db.query(
    `INSERT INTO auth.users (username, email, password_hash, display_name, global_role)
     VALUES ($1, $2, $3, $4, 'ADMIN')
     ON CONFLICT (username) DO UPDATE
     SET password_hash = EXCLUDED.password_hash, global_role = 'ADMIN', updated_at = NOW()
     WHERE auth.users.email = EXCLUDED.email
     RETURNING username`,
    [username, email, await hashPassword(password), username],
  );
  if (account.rowCount === 0) {
    throw new Error('Username admin already belongs to another account.');
  }
  console.log(`Local admin ready. Username: ${username}. Password: ${password}.`);
} finally {
  await db.close();
}
