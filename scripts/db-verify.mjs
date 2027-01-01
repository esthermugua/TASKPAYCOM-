import 'dotenv/config';
import pg from 'pg';

const { Pool } = pg;

const REQUIRED_TABLES = [
  'client_payment_records',
  'account_activation_fee_payments',
  'payment_provider_events',
  'financial_transaction_ledger',
  'invoices_and_receipts',
  'payment_reconciliation',
  'idempotency_records',
  'financial_audit_logs',
];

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

async function verifyDatabase() {
  const connectionString = (process.env.DATABASE_URL || '').trim();
  if (!connectionString || !(connectionString.startsWith('postgres://') || connectionString.startsWith('postgresql://'))) {
    console.log('DATABASE_URL is not configured yet.');
    console.log('Set DATABASE_URL in your environment, run `npm run db:migrate`, then re-run `npm run db:verify`.');
    process.exit(1);
  }

  const pool = new Pool({
    connectionString,
    ssl: getSslConfig(connectionString),
    max: 1,
    connectionTimeoutMillis: 15_000,
  });

  try {
    const start = Date.now();
    await pool.query('SELECT 1');
    const latencyMs = Date.now() - start;
    console.log(`Connection test: PASSED (${latencyMs} ms)`);

    const tablesResult = await pool.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_type = 'BASE TABLE'
      ORDER BY table_name ASC;
    `);
    const existingSet = new Set(tablesResult.rows.map((row) => row.table_name));

    const missing = REQUIRED_TABLES.filter((name) => !existingSet.has(name));
    console.log(`Required tables present: ${REQUIRED_TABLES.length - missing.length}/${REQUIRED_TABLES.length}`);

    for (const table of REQUIRED_TABLES) {
      if (existingSet.has(table)) {
        const countRes = await pool.query(`SELECT COUNT(*)::text AS count FROM "${table}"`);
        console.log(`  [OK] ${table} (${countRes.rows[0]?.count || '0'} rows)`);
      } else {
        console.log(`  [MISSING] ${table}`);
      }
    }

    if (existingSet.has('schema_migrations')) {
      const migRes = await pool.query(
        'SELECT filename, applied_at FROM schema_migrations ORDER BY applied_at ASC',
      );
      console.log(`Applied migrations (${migRes.rows.length}):`);
      for (const row of migRes.rows) {
        console.log(`  - ${row.filename} (${new Date(row.applied_at).toISOString()})`);
      }
    } else {
      console.log('Applied migrations: schema_migrations table not present yet.');
    }

    if (missing.length > 0) {
      console.log('Verification FAILED: missing required tables. Run `npm run db:migrate`.');
      process.exitCode = 1;
    } else {
      console.log('Verification PASSED: Neon PostgreSQL connection and schema are ready.');
    }
  } finally {
    await pool.end();
  }
}

verifyDatabase().catch((err) => {
  console.error('Database verification failed:', err instanceof Error ? err.name : 'UnknownError');
  process.exit(1);
});
