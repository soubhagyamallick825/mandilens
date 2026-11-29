import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import {
  buildSessionCookie,
  getFirestoreDb,
  getSessionUser,
  isDbConfigured,
  parseCookies,
  userDocId,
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
    const db = getFirestoreDb();
    const user = await getSessionUser(request, db);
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
        error: 'Firebase database not connected yet. Set Firebase Service Account credentials in Vercel.',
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
    const db = getFirestoreDb();
    const action = String(body.action || '');

    if (action === 'logout') {
      const cookies = parseCookies(request);
      if (cookies.mandilens_sid) {
        await db.collection('mandilens_sessions').doc(cookies.mandilens_sid).delete().catch(() => {});
      }
      return Response.json(
        { ok: true },
        { headers: { 'Set-Cookie': buildSessionCookie('', 0, request) } }
      );
    }

    if (action === 'role') {
      const user = await getSessionUser(request, db);
      if (!user) {
        return Response.json({ error: 'Not signed in.' }, { status: 401 });
      }
      const nextRole = Number(body.role);
      if (!Number.isInteger(nextRole) || nextRole < 0 || nextRole > 3) {
        return Response.json({ error: 'Invalid role.' }, { status: 400 });
      }
      await db.collection('mandilens_users').doc(user.id).update({ role: nextRole });
      return Response.json({ user: { ...user, role: nextRole } });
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

      const uid = userDocId(identifier);
      const userRef = db.collection('mandilens_users').doc(uid);
      const passwordHash = hashPassword(password);
      const nowIso = new Date().toISOString();

      try {
        await userRef.create({
          name,
          identifier,
          passwordHash,
          role,
          village,
          createdAt: nowIso,
        });
      } catch (createErr) {
        if (createErr?.code === 6 || /ALREADY_EXISTS/i.test(String(createErr?.message || ''))) {
          return Response.json(
            { error: 'An account already exists for this phone number or email. Please sign in.' },
            { status: 409 }
          );
        }
        throw createErr;
      }

      const user = { id: uid, name, identifier, role, village };
      const token = randomBytes(32).toString('hex');
      const maxAge = 60 * 60 * 24 * 30;
      await db.collection('mandilens_sessions').doc(token).set({
        userId: uid,
        expiresAtMs: Date.now() + maxAge * 1000,
        createdAt: nowIso,
      });

      return Response.json(
        { user },
        { status: 201, headers: { 'Set-Cookie': buildSessionCookie(token, maxAge, request) } }
      );
    }

    if (action === 'login') {
      if (!identifier || !password) {
        return Response.json({ error: 'Enter both phone/email and password.' }, { status: 400 });
      }
      const uid = userDocId(identifier);
      const snap = await db.collection('mandilens_users').doc(uid).get();
      const row = snap.exists ? snap.data() : null;
      if (!row || !verifyPassword(password, row.passwordHash)) {
        return Response.json({ error: 'Invalid phone/email or password.' }, { status: 401 });
      }
      const user = {
        id: snap.id,
        name: row.name,
        identifier: row.identifier,
        role: row.role ?? 0,
        village: row.village || '',
      };
      const token = randomBytes(32).toString('hex');
      const maxAge = 60 * 60 * 24 * 30;
      await db.collection('mandilens_sessions').doc(token).set({
        userId: snap.id,
        expiresAtMs: Date.now() + maxAge * 1000,
        createdAt: new Date().toISOString(),
      });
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
