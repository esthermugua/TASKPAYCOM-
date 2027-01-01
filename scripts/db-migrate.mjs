import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MIGRATIONS_DIR = path.resolve(__dirname, '..', 'drizzle');

function getSslConfig(connectionString) {
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      return false;
    }
    const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
    if (sslMode === 'disable') return false;
    return { rejectUnauthorized: true };
  } catch {
    return { rejectUnauthorized: true };
  }
}

async function runMigrations() {
  const connectionString = (process.env.DATABASE_URL || '').trim();
  if (!connectionString || !(connectionString.startsWith('postgres://') || connectionString.startsWith('postgresql://'))) {
    console.log('DATABASE_URL is not configured yet.');
    console.log('To run migrations against Neon PostgreSQL:');
    console.log('  1. Provision a Neon database and copy its pooled/direct PostgreSQL connection URI.');
    console.log('  2. Set DATABASE_URL in your local .env (and in Vercel Environment Variables).');
    console.log('  3. Re-run: npm run db:migrate');
    process.exit(1);
  }

  if (!fs.existsSync(MIGRATIONS_DIR)) {
    console.error(`Migrations directory not found at ${MIGRATIONS_DIR}`);
    process.exit(1);
  }

  const sqlFiles = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  if (sqlFiles.length === 0) {
    console.log('No SQL migration files found in ./drizzle.');
    return;
  }

  const pool = new Pool({
    connectionString,
    ssl: getSslConfig(connectionString),
    max: 1,
    connectionTimeoutMillis: 15_000,
  });

  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS "schema_migrations" (
        "filename" text PRIMARY KEY,
        "checksum_sha256" text NOT NULL,
        "applied_at" timestamptz NOT NULL DEFAULT now()
      );
    `);

    const appliedRows = await client.query('SELECT filename, checksum_sha256 FROM schema_migrations');
    const appliedMap = new Map(appliedRows.rows.map((r) => [r.filename, r.checksum_sha256]));

    let appliedCount = 0;
    for (const filename of sqlFiles) {
      const fullPath = path.join(MIGRATIONS_DIR, filename);
      const sqlContent = fs.readFileSync(fullPath, 'utf8');
      const checksum = crypto.createHash('sha256').update(sqlContent, 'utf8').digest('hex');

      if (appliedMap.has(filename)) {
        const existingChecksum = appliedMap.get(filename);
        if (existingChecksum !== checksum) {
          throw new Error(
            `Checksum mismatch for already-applied migration "${filename}". Never edit applied migrations; add a new migration file instead.`,
          );
        }
        console.log(`Skipping already applied migration: ${filename}`);
        continue;
      }

      console.log(`Applying migration: ${filename}`);
      await client.query('BEGIN');
      try {
        await client.query(sqlContent);
        await client.query(
          'INSERT INTO schema_migrations (filename, checksum_sha256) VALUES ($1, $2)',
          [filename, checksum],
        );
        await client.query('COMMIT');
        appliedCount += 1;
        console.log(`Applied migration: ${filename}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    console.log(`Migration complete. Newly applied: ${appliedCount}. Total tracked: ${appliedMap.size + appliedCount}.`);
  } finally {
    client.release();
    await pool.end();
  }
}

runMigrations().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : 'Unknown error');
  process.exit(1);
});
