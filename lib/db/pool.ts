import { Pool, types } from "pg";

// Dates come back as ISO strings, the way the app has always read them.
const toIso = (v: string) => new Date(v).toISOString();
types.setTypeParser(1184, toIso); // timestamptz
types.setTypeParser(1114, (v) => toIso(`${v}Z`)); // timestamp (stored as UTC)
types.setTypeParser(1082, (v) => v); // date stays "YYYY-MM-DD"

const globalForPool = globalThis as unknown as { __pkPool?: Pool };

/** One shared connection pool to Neon (DATABASE_URL, the pooled connection string). */
export function getPool(): Pool {
  if (!globalForPool.__pkPool) {
    // Without DATABASE_URL the pool is still created (so the build and
    // /api/health load), and queries fail until it is set.
    globalForPool.__pkPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
  }
  return globalForPool.__pkPool;
}

export function dbConfigured() {
  return !!process.env.DATABASE_URL;
}
