import { Pool } from 'pg';

// Never reuse the production connection. A dedicated, explicitly initialized
// fixture database must also carry the marker before any order query is allowed.
let pool: Pool | undefined;
export async function getShukTestDb() {
  const url = process.env.SHUK_ADMIN_V2_TEST_DB_URL;
  const start = process.env.SHUK_ADMIN_V2_TEST_START;
  if (process.env.VERCEL_ENV !== 'preview' ||
      process.env.VERCEL_GIT_COMMIT_REF !== 'supercrispy-admin-v2' ||
      process.env.SHUK_ADMIN_V2_TEST_ENABLED !== 'true' ||
      !url || url === process.env.DATABASE_URL || !start || !Number.isFinite(Date.parse(start))) return null;
  try {
    const test = new URL(url);
    const primary = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
    // The same server and database must not be used, even with another username.
    if (primary && test.hostname === primary.hostname && test.pathname === primary.pathname) return null;
    if (!pool) pool = new Pool({connectionString:url, max:3, connectionTimeoutMillis:5000, idleTimeoutMillis:10000});
    const marker = await pool.query("SELECT purpose FROM public.shuk_test_environment WHERE purpose = $1", ['shuk-v2-synthetic-only']);
    if (marker.rowCount !== 1) return null;
    return {pool,cutover:new Date(start).toISOString()};
  } catch { return null; }
}
