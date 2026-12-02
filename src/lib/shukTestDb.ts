import { Pool } from 'pg';
import { createHash, X509Certificate } from 'crypto';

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
    if (!pool) {
      // Download the public Supabase CA over HTTPS. Pin the reviewed certificate
      // file hash; reject any mismatch or download failure. Keep hostname and
      // certificate verification enabled. URL sslmode would override pg's ssl object.
      const caResponse = await fetch('https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt', {
        redirect: 'error', signal: AbortSignal.timeout(5000), cache: 'no-store'
      });
      if (!caResponse.ok) return blocked('ca_download_failed');
      const caBytes = Buffer.from(await caResponse.arrayBuffer());
      if (caBytes.length > 16384 ||
          createHash('sha256').update(caBytes).digest('hex') !== '700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7') {
        return blocked('ca_fingerprint_mismatch');
      }
      const certificate = new X509Certificate(caBytes);
      if (!certificate.ca || Date.parse(certificate.validTo) <= Date.now()) return blocked('ca_invalid');
      for (const key of ['sslmode','sslrootcert','sslcert','sslkey','ssl']) test.searchParams.delete(key);
      pool = new Pool({connectionString:test.toString(),ssl:{ca:certificate.toString(),rejectUnauthorized:true},max:3,connectionTimeoutMillis:5000,idleTimeoutMillis:10000});
    }
    const marker = await pool.query("SELECT purpose FROM public.shuk_test_environment WHERE purpose = $1", ['shuk-v2-synthetic-only']);
    if (marker.rowCount !== 1) return blocked('missing_fixture_marker');
    return {pool,cutover:new Date(start).toISOString()};
  } catch (e: unknown) {
    const code = typeof e === 'object' && e !== null && 'code' in e ? String(e.code) : '';
    return blocked('connection_failed:' + (/^[A-Z0-9_]{1,40}$/.test(code) ? code : 'UNKNOWN'));
  }
}
