import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

export const DEFAULT_POOLS = {
  'Grade A': { f: 185, n: 14, mine: 0 },
  'Grade B': { f: 30, n: 1, mine: 0 },
  FAQ: { f: 0, n: 0, mine: 0 },
};

let _db = null;

function parseServiceAccount() {
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (raw) {
    try {
      const jsonStr = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
      const parsed = JSON.parse(jsonStr);
      if (parsed.private_key) {
        parsed.private_key = String(parsed.private_key).replace(/\\n/g, '\n');
      }
      return parsed;
    } catch (err) {
      console.error('Invalid FIREBASE_SERVICE_ACCOUNT_JSON:', err);
      return null;
    }
  }

  const projectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
  if (projectId && clientEmail && privateKey) {
    return { project_id: projectId, client_email: clientEmail, private_key: privateKey };
  }
  return null;
}

export function isDbConfigured() {
  return Boolean(parseServiceAccount());
}

export function getFirestoreDb() {
  if (_db) return _db;
  const creds = parseServiceAccount();
  if (!creds) return null;
  const app = getApps().length ? getApps()[0] : initializeApp({ credential: cert(creds) });
  _db = getFirestore(app);
  return _db;
}

export function userDocId(identifier) {
  return Buffer.from(identifier, 'utf8').toString('base64url');
}

export async function ensureSeedState(db) {
  const ref = db.collection('mandilens_state').doc('current');
  const snap = await ref.get();
  if (!snap.exists) {
    const now = new Date().toISOString();
    const initial = {
      pools: structuredClone(DEFAULT_POOLS),
      deal: null,
      tk: 0,
      milestone: 0,
      bid: false,
      updatedBy: 'Initial seed',
      updatedAt: now,
    };
    await ref.set(initial);
    return initial;
  }
  return snap.data();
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

export async function getSessionUser(request, db) {
  const cookies = parseCookies(request);
  const token = cookies.mandilens_sid;
  if (!token) return null;
  const sessSnap = await db.collection('mandilens_sessions').doc(token).get();
  if (!sessSnap.exists) return null;
  const sess = sessSnap.data();
  if (!sess || !sess.userId || Number(sess.expiresAtMs || 0) <= Date.now()) {
    await db.collection('mandilens_sessions').doc(token).delete().catch(() => {});
    return null;
  }
  const userSnap = await db.collection('mandilens_users').doc(sess.userId).get();
  if (!userSnap.exists) return null;
  const u = userSnap.data();
  return {
    id: userSnap.id,
    name: u.name,
    identifier: u.identifier,
    role: u.role ?? 0,
    village: u.village || '',
  };
}
