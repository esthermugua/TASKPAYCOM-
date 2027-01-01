import pg from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema.ts';

const { Pool } = pg;

export type TaskpayPgDb = NodePgDatabase<typeof schema>;

let poolInstance: pg.Pool | null = null;
let dbInstance: TaskpayPgDb | null = null;

/**
 * Checks whether a Neon / PostgreSQL DATABASE_URL is configured on the server.
 * Never returns or logs the connection string itself.
 */
export function isDatabaseConfigured(): boolean {
  const raw = (process.env.DATABASE_URL || '').trim();
  return raw.startsWith('postgres://') || raw.startsWith('postgresql://');
}

function shouldUseSsl(connectionString: string): boolean {
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      return false;
    }
    const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
    if (sslMode === 'disable') return false;
    return true;
  } catch {
    return true;
  }
}

/**
 * Lazily initializes the pg.Pool for Neon PostgreSQL (compatible with both
 * local Express and Vercel serverless functions). Never probes the database
 * at module import or server startup.
 */
export function getPgPool(): pg.Pool {
  const connectionString = (process.env.DATABASE_URL || '').trim();
  if (!connectionString || !isDatabaseConfigured()) {
    throw new Error('DATABASE_URL is not configured on the server.');
  }

  if (!poolInstance) {
    const useSsl = shouldUseSsl(connectionString);
    poolInstance = new Pool({
      connectionString,
      ssl: useSsl ? { rejectUnauthorized: true } : false,
      max: Number(process.env.VERCEL ? 3 : 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });

    poolInstance.on('error', () => {
      // Logged safely without printing connection details or credentials.
      console.error('[TASKPAY Neon DB] Idle PostgreSQL client error.');
    });
  }

  return poolInstance;
}

export function getDb(): TaskpayPgDb {
  if (!dbInstance) {
    dbInstance = drizzle(getPgPool(), { schema });
  }
  return dbInstance;
}

/**
 * Wraps database operations so internal schema/host/credential details are
 * never leaked in API error responses.
 */
export class SafeDatabaseError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SafeDatabaseError';
  }
}

export async function runWithDbErrorBoundary<T>(
  operationLabel: string,
  fn: (db: TaskpayPgDb) => Promise<T>,
): Promise<T> {
  if (!isDatabaseConfigured()) {
    throw new SafeDatabaseError('PostgreSQL database is not configured yet (DATABASE_URL missing).');
  }
  try {
    return await fn(getDb());
  } catch (err) {
    console.error(`[TASKPAY Neon DB] Operation failed (${operationLabel}):`, err instanceof Error ? err.name : 'UnknownError');
    throw new SafeDatabaseError(`Database operation failed (${operationLabel}).`, { cause: err });
  }
}
