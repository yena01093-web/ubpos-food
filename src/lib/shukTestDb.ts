import { Pool } from 'pg';

// Isolated synthetic project; never fall back to production credentials.
let pool: Pool | undefined;
const TEST_REF = 'fokopjtjsnagemwupkmk';
function blocked(reason: string) {
  console.warn('[shuk-v2-db] ' + reason);
  return null;
}
function tenant(u: URL): string | null {
  const direct = /^db\.([a-z0-9]+)\.supabase\.co$/.exec(u.hostname);
  if (direct) return direct[1];
  if (u.hostname.endsWith('.pooler.supabase.com')) {
    const parts = decodeURIComponent(u.username).split('.');
    return parts.length === 2 && /^[a-z0-9]+$/.test(parts[1]) ? parts[1] : null;
  }
  return null;
}
export async function getShukTestDb() {
  const url = process.env.SHUK_ADMIN_V2_TEST_DB_URL;
  const start = process.env.SHUK_ADMIN_V2_TEST_START;
  if (process.env.VERCEL_ENV !== 'preview') return blocked('not_preview');
  if (process.env.VERCEL_GIT_COMMIT_REF !== 'supercrispy-admin-v2') return blocked('wrong_branch');
  if (process.env.SHUK_ADMIN_V2_TEST_ENABLED !== 'true') return blocked('disabled');
  if (!url || !start || !Number.isFinite(Date.parse(start))) return blocked('missing_or_invalid_config');
  if (url === process.env.DATABASE_URL) return blocked('same_connection');
  try {
    const test = new URL(url);
    const primary = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
    // Shared Supavisor hosts serve many separate projects. Compare project
    // identities, not only hostname and database name ('postgres').
    if (tenant(test) !== TEST_REF) return blocked('unexpected_test_project');
    if (primary && (tenant(primary) === TEST_REF ||
        (primary.hostname === test.hostname && primary.pathname === test.pathname && !tenant(primary)))) {
      return blocked('possible_primary_overlap');
    }
    if (!pool) pool = new Pool({connectionString:url, max:3, connectionTimeoutMillis:5000, idleTimeoutMillis:10000});
    const marker = await pool.query("SELECT purpose FROM public.shuk_test_environment WHERE purpose = $1", ['shuk-v2-synthetic-only']);
    if (marker.rowCount !== 1) return blocked('missing_fixture_marker');
    return {pool,cutover:new Date(start).toISOString()};
  } catch (e: unknown) {
    const code = typeof e === 'object' && e !== null && 'code' in e ? String(e.code) : '';
    return blocked('connection_failed:' + (/^[A-Z0-9_]{1,40}$/.test(code) ? code : 'UNKNOWN'));
  }
}
