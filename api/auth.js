import {
  appendSessionCookies,
  firebaseAuthCall,
  fsGetDoc,
  fsSetDoc,
  isDbConfigured,
  resolveAuthSession,
  toAuthEmail,
} from '../lib/db.js';

const MAX_AGE = 60 * 60 * 24 * 30;

function friendlyAuthError(code) {
  if (/EMAIL_EXISTS/i.test(code)) {
    return { status: 409, message: 'An account already exists for this phone number or email. Please sign in.' };
  }
  if (/EMAIL_NOT_FOUND|INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS/i.test(code)) {
    return { status: 401, message: 'Invalid phone/email or password.' };
  }
  if (/WEAK_PASSWORD/i.test(code)) {
    return { status: 400, message: 'Password must be at least 6 characters.' };
  }
  if (/INVALID_EMAIL/i.test(code)) {
    return { status: 400, message: 'Please enter a valid phone number or email.' };
  }
  if (/TOO_MANY_ATTEMPTS_TRY_LATER/i.test(code)) {
    return { status: 429, message: 'Too many attempts. Please wait a minute and try again.' };
  }
  return { status: 400, message: 'Authentication failed. Please check your details.' };
}

export async function GET(request) {
  if (!isDbConfigured()) {
    return Response.json({ dbConfigured: false, user: null });
  }
  try {
    const sess = await resolveAuthSession(request);
    if (!sess || sess.isAnon) {
      return Response.json({ dbConfigured: true, user: null });
    }
    const profile = await fsGetDoc('mandilens_users', sess.uid, sess.idToken);
    if (!profile) {
      return Response.json({ dbConfigured: true, user: null });
    }
    const headers = new Headers();
    if (sess.refreshed) {
      appendSessionCookies(headers, { ...sess, anon: false }, MAX_AGE, request);
    }
    return Response.json(
      {
        dbConfigured: true,
        user: {
          id: sess.uid,
          name: profile.name,
          identifier: profile.identifier,
          role: profile.role ?? 0,
          village: profile.village || '',
        },
      },
      { headers }
    );
  } catch (err) {
    console.error('GET /api/auth error:', err);
    return Response.json({ dbConfigured: true, user: null });
  }
}

export async function POST(request) {
  if (!isDbConfigured()) {
    return Response.json(
      {
        error: 'Firebase database not connected yet.',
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
    const action = String(body.action || '');

    if (action === 'logout') {
      const headers = new Headers();
      appendSessionCookies(headers, { uid: '', idToken: '', refreshToken: '', anon: false }, 0, request);
      return Response.json({ ok: true }, { headers });
    }

    if (action === 'role') {
      const sess = await resolveAuthSession(request);
      if (!sess || sess.isAnon) {
        return Response.json({ error: 'Not signed in.' }, { status: 401 });
      }
      const nextRole = Number(body.role);
      if (!Number.isInteger(nextRole) || nextRole < 0 || nextRole > 3) {
        return Response.json({ error: 'Invalid role.' }, { status: 400 });
      }
      const updated = await fsSetDoc(
        'mandilens_users',
        sess.uid,
        { role: nextRole },
        sess.idToken,
        ['role']
      );
      const headers = new Headers();
      if (sess.refreshed) {
        appendSessionCookies(headers, { ...sess, anon: false }, MAX_AGE, request);
      }
      return Response.json(
        {
          user: {
            id: sess.uid,
            name: updated.name,
            identifier: updated.identifier,
            role: updated.role ?? nextRole,
            village: updated.village || '',
          },
        },
        { headers }
      );
    }

    const rawIdentifier = String(body.identifier || '').trim();
    const password = String(body.password || '');
    const email = toAuthEmail(rawIdentifier);

    if (action === 'register') {
      const name = String(body.name || '').trim();
      const village = String(body.village || '').trim();
      const role = Number.isInteger(Number(body.role)) ? Math.min(3, Math.max(0, Number(body.role))) : 0;

      if (name.length < 2) {
        return Response.json({ error: 'Please enter your full name (at least 2 characters).' }, { status: 400 });
      }
      if (rawIdentifier.length < 5) {
        return Response.json({ error: 'Please enter a valid phone number or email.' }, { status: 400 });
      }
      if (password.length < 6) {
        return Response.json({ error: 'Password must be at least 6 characters.' }, { status: 400 });
      }

      let authRes;
      try {
        authRes = await firebaseAuthCall('accounts:signUp', {
          email,
          password,
          returnSecureToken: true,
        });
      } catch (authErr) {
        const mapped = friendlyAuthError(authErr.code);
        return Response.json({ error: mapped.message }, { status: mapped.status });
      }

      const uid = authRes.localId;
      const nowIso = new Date().toISOString();
      await fsSetDoc(
        'mandilens_users',
        uid,
        {
          name,
          identifier: rawIdentifier.toLowerCase(),
          role,
          village,
          createdAt: nowIso,
        },
        authRes.idToken
      );

      const user = { id: uid, name, identifier: rawIdentifier.toLowerCase(), role, village };
      const headers = new Headers();
      appendSessionCookies(
        headers,
        { uid, idToken: authRes.idToken, refreshToken: authRes.refreshToken, anon: false },
        MAX_AGE,
        request
      );
      return Response.json({ user }, { status: 201, headers });
    }

    if (action === 'login') {
      if (!rawIdentifier || !password) {
        return Response.json({ error: 'Enter both phone/email and password.' }, { status: 400 });
      }

      let authRes;
      try {
        authRes = await firebaseAuthCall('accounts:signInWithPassword', {
          email,
          password,
          returnSecureToken: true,
        });
      } catch (authErr) {
        const mapped = friendlyAuthError(authErr.code);
        return Response.json({ error: mapped.message }, { status: mapped.status });
      }

      const uid = authRes.localId;
      let profile = await fsGetDoc('mandilens_users', uid, authRes.idToken);
      if (!profile) {
        profile = await fsSetDoc(
          'mandilens_users',
          uid,
          {
            name: rawIdentifier.split('@')[0] || 'MandiLens User',
            identifier: rawIdentifier.toLowerCase(),
            role: 0,
            village: '',
            createdAt: new Date().toISOString(),
          },
          authRes.idToken
        );
      }

      const user = {
        id: uid,
        name: profile.name,
        identifier: profile.identifier,
        role: profile.role ?? 0,
        village: profile.village || '',
      };
      const headers = new Headers();
      appendSessionCookies(
        headers,
        { uid, idToken: authRes.idToken, refreshToken: authRes.refreshToken, anon: false },
        MAX_AGE,
        request
      );
      return Response.json({ user }, { headers });
    }

    return Response.json({ error: 'Unsupported auth action.' }, { status: 400 });
  } catch (err) {
    console.error('POST /api/auth error:', err);
    return Response.json({ error: 'Authentication server error.' }, { status: 500 });
  }
}
