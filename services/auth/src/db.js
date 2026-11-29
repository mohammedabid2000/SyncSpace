import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;

const currentDir = path.dirname(fileURLToPath(import.meta.url));

export function createDatabase(databaseUrl) {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });

  pool.on(
    'error', (err) => {
      console.error('Unexpected PostgreSQL pool error:', err.message);
  });

  async function initSchema() {
    const sqlPath = path.join(currentDir, 'migrations', '001_init_auth_schema.sql');
    const sql = await fs.readFile(sqlPath, 'utf8');
    await pool.query(sql);
  }

  async function ping() {
    await pool.query('SELECT 1');
  }

  async function close() {
    await pool.end();
  }

  return {
    pool,
    query: (text, params) => pool.query(text, params),
    initSchema,
    ping,
    close,
  };
};