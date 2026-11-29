import { neon } from '@neondatabase/serverless';

export const DEFAULT_POOLS = {
  'Grade A': { f: 185, n: 14, mine: 0 },
  'Grade B': { f: 30, n: 1, mine: 0 },
  FAQ: { f: 0, n: 0, mine: 0 },
};

let _sql = null;
let _schemaPromise = null;

export function getDatabaseUrl() {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
}

export function isDbConfigured() {
  return Boolean(getDatabaseUrl());
}

export function getSql() {
  const url = getDatabaseUrl();
  if (!url) return null;
  if (!_sql) {
    _sql = neon(url);
  }
  return _sql;
}

export async function ensureSchema(sql) {
  if (!_schemaPromise) {
    _schemaPromise = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS mandilens_users (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          identifier TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          role INTEGER NOT NULL DEFAULT 0,
          village TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS mandilens_sessions (
          token TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES mandilens_users(id) ON DELETE CASCADE,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS mandilens_state (
          id INTEGER PRIMARY KEY,
          pools_json JSONB NOT NULL,
          deal_json JSONB,
          tk INTEGER NOT NULL DEFAULT 0,
          milestone INTEGER NOT NULL DEFAULT 0,
          bid_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
          updated_by TEXT NOT NULL DEFAULT 'System seed',
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS mandilens_audit (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES mandilens_users(id) ON DELETE SET NULL,
          user_name TEXT NOT NULL,
          action TEXT NOT NULL,
          details JSONB,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`
        INSERT INTO mandilens_state (id, pools_json, deal_json, tk, milestone, bid_confirmed, updated_by)
        VALUES (1, ${JSON.stringify(DEFAULT_POOLS)}::jsonb, NULL, 0, 0, FALSE, 'Initial seed')
        ON CONFLICT (id) DO NOTHING
      `;
    })().catch((err) => {
      _schemaPromise = null;
      throw err;
    });
  }
  await _schemaPromise;
}

export function parseCookies(request) {
  const raw = request.headers.get('cookie') || '';
  const out = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k) out[k] = decodeURIComponent(v);
    }
  }
  return out;
}

export function buildSessionCookie(token, maxAgeSeconds, request) {
  const url = request?.url || '';
  const isHttps = url.startsWith('https://') || Boolean(process.env.VERCEL);
  const parts = [
    `mandilens_sid=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

export async function getSessionUser(request, sql) {
  const cookies = parseCookies(request);
  const token = cookies.mandilens_sid;
  if (!token) return null;
  const rows = await sql`
    SELECT u.id, u.name, u.identifier, u.role, u.village
    FROM mandilens_sessions s
    JOIN mandilens_users u ON u.id = s.user_id
    WHERE s.token = ${token} AND s.expires_at > NOW()
    LIMIT 1
  `;
  return rows[0] || null;
}
