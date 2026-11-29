import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import {
  buildSessionCookie,
  ensureSchema,
  getSessionUser,
  getSql,
  isDbConfigured,
  parseCookies,
} from '../lib/db.js';

function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hex] = String(stored || '').split(':');
  if (!salt || !hex) return false;
  const candidate = scryptSync(password, salt, 64);
  const target = Buffer.from(hex, 'hex');
  if (candidate.length !== target.length) return false;
  return timingSafeEqual(candidate, target);
}

function normalizeIdentifier(raw) {
  return String(raw || '').trim().toLowerCase();
}

export async function GET(request) {
  if (!isDbConfigured()) {
    return Response.json({ dbConfigured: false, user: null });
  }
  try {
    const sql = getSql();
    await ensureSchema(sql);
    const user = await getSessionUser(request, sql);
    return Response.json({ dbConfigured: true, user });
  } catch (err) {
    console.error('GET /api/auth error:', err);
    return Response.json(
      { dbConfigured: true, user: null, error: 'Unable to verify session.' },
      { status: 500 }
    );
  }
}

export async function POST(request) {
  if (!isDbConfigured()) {
    return Response.json(
      {
        error: 'Database not connected yet. Connect Neon Postgres (DATABASE_URL) in Vercel.',
        code: 'DB_NOT_CONFIGURED',
      },
      { status: 503 }
    );
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  try {
    const sql = getSql();
    await ensureSchema(sql);
    const action = String(body.action || '');

    if (action === 'logout') {
      const cookies = parseCookies(request);
      if (cookies.mandilens_sid) {
        await sql`DELETE FROM mandilens_sessions WHERE token = ${cookies.mandilens_sid}`;
      }
      return Response.json(
        { ok: true },
        { headers: { 'Set-Cookie': buildSessionCookie('', 0, request) } }
      );
    }

    if (action === 'role') {
      const user = await getSessionUser(request, sql);
      if (!user) {
        return Response.json({ error: 'Not signed in.' }, { status: 401 });
      }
      const nextRole = Number(body.role);
      if (!Number.isInteger(nextRole) || nextRole < 0 || nextRole > 3) {
        return Response.json({ error: 'Invalid role.' }, { status: 400 });
      }
      const updated = await sql`
        UPDATE mandilens_users
        SET role = ${nextRole}
        WHERE id = ${user.id}
        RETURNING id, name, identifier, role, village
      `;
      return Response.json({ user: updated[0] });
    }

    const identifier = normalizeIdentifier(body.identifier);
    const password = String(body.password || '');

    if (action === 'register') {
      const name = String(body.name || '').trim();
      const village = String(body.village || '').trim();
      const role = Number.isInteger(Number(body.role)) ? Math.min(3, Math.max(0, Number(body.role))) : 0;

      if (name.length < 2) {
        return Response.json({ error: 'Please enter your full name (at least 2 characters).' }, { status: 400 });
      }
      if (identifier.length < 5) {
        return Response.json({ error: 'Please enter a valid phone number or email.' }, { status: 400 });
      }
      if (password.length < 6) {
        return Response.json({ error: 'Password must be at least 6 characters.' }, { status: 400 });
      }

      const existing = await sql`
        SELECT id FROM mandilens_users WHERE identifier = ${identifier} LIMIT 1
      `;
      if (existing.length > 0) {
        return Response.json(
          { error: 'An account already exists for this phone number or email. Please sign in.' },
          { status: 409 }
        );
      }

      const passwordHash = hashPassword(password);
      const inserted = await sql`
        INSERT INTO mandilens_users (name, identifier, password_hash, role, village)
        VALUES (${name}, ${identifier}, ${passwordHash}, ${role}, ${village})
        RETURNING id, name, identifier, role, village
      `;
      const user = inserted[0];
      const token = randomBytes(32).toString('hex');
      const maxAge = 60 * 60 * 24 * 30;
      await sql`
        INSERT INTO mandilens_sessions (token, user_id, expires_at)
        VALUES (${token}, ${user.id}, NOW() + INTERVAL '30 days')
      `;

      return Response.json(
        { user },
        { status: 201, headers: { 'Set-Cookie': buildSessionCookie(token, maxAge, request) } }
      );
    }

    if (action === 'login') {
      if (!identifier || !password) {
        return Response.json({ error: 'Enter both phone/email and password.' }, { status: 400 });
      }
      const rows = await sql`
        SELECT id, name, identifier, password_hash, role, village
        FROM mandilens_users
        WHERE identifier = ${identifier}
        LIMIT 1
      `;
      const row = rows[0];
      if (!row || !verifyPassword(password, row.password_hash)) {
        return Response.json({ error: 'Invalid phone/email or password.' }, { status: 401 });
      }
      const user = {
        id: row.id,
        name: row.name,
        identifier: row.identifier,
        role: row.role,
        village: row.village,
      };
      const token = randomBytes(32).toString('hex');
      const maxAge = 60 * 60 * 24 * 30;
      await sql`
        INSERT INTO mandilens_sessions (token, user_id, expires_at)
        VALUES (${token}, ${user.id}, NOW() + INTERVAL '30 days')
      `;
      return Response.json(
        { user },
        { headers: { 'Set-Cookie': buildSessionCookie(token, maxAge, request) } }
      );
    }

    return Response.json({ error: 'Unsupported auth action.' }, { status: 400 });
  } catch (err) {
    console.error('POST /api/auth error:', err);
    return Response.json({ error: 'Authentication server error.' }, { status: 500 });
  }
}
