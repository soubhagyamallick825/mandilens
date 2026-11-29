export const DEFAULT_POOLS = {
  'Grade A': { f: 185, n: 14, mine: 0 },
  'Grade B': { f: 30, n: 1, mine: 0 },
  FAQ: { f: 0, n: 0, mine: 0 },
};

export function getFirebaseConfig() {
  const projectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
  const apiKey = (process.env.FIREBASE_API_KEY || '').trim();
  return { projectId, apiKey };
}

export function isDbConfigured() {
  const { projectId, apiKey } = getFirebaseConfig();
  return Boolean(projectId && apiKey);
}

export function toAuthEmail(rawIdentifier) {
  const clean = String(rawIdentifier || '').trim().toLowerCase();
  if (clean.includes('@')) return clean;
  const alnum = clean.replace(/[^a-z0-9]/g, '');
  return `${alnum}@phone.mandilens.app`;
}

export function toFsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  }
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsValue) } };
  if (typeof v === 'object') {
    const fields = {};
    for (const [k, val] of Object.entries(v)) {
      if (val !== undefined) fields[k] = toFsValue(val);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}

export function fromFsValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return String(v.stringValue);
  if ('timestampValue' in v) return String(v.timestampValue);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromFsValue);
  if ('mapValue' in v) {
    const out = {};
    for (const [k, val] of Object.entries(v.mapValue.fields || {})) {
      out[k] = fromFsValue(val);
    }
    return out;
  }
  return null;
}

export function fromFsDoc(doc) {
  if (!doc || !doc.fields) return null;
  const out = {};
  for (const [k, val] of Object.entries(doc.fields)) {
    out[k] = fromFsValue(val);
  }
  if (doc.name) {
    out._id = doc.name.split('/').pop();
  }
  return out;
}

export function fsBaseUrl(projectId) {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
}

export async function fsGetDoc(collection, docId, idToken) {
  const { projectId } = getFirebaseConfig();
  const headers = idToken ? { Authorization: `Bearer ${idToken}` } : {};
  const res = await fetch(`${fsBaseUrl(projectId)}/${collection}/${encodeURIComponent(docId)}`, {
    headers,
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Firestore GET ${collection}/${docId} failed (${res.status}): ${txt}`);
  }
  return fromFsDoc(await res.json());
}

export async function fsSetDoc(collection, docId, data, idToken, updateFields = null) {
  const { projectId } = getFirebaseConfig();
  let url = `${fsBaseUrl(projectId)}/${collection}/${encodeURIComponent(docId)}`;
  if (Array.isArray(updateFields) && updateFields.length) {
    const mask = updateFields.map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`).join('&');
    url += `?${mask}`;
  }
  const fields = {};
  for (const [k, val] of Object.entries(data)) {
    if (val !== undefined) fields[k] = toFsValue(val);
  }
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Firestore PATCH ${collection}/${docId} failed (${res.status}): ${txt}`);
  }
  return fromFsDoc(await res.json());
}

export async function fsAddDoc(collection, data, idToken) {
  const { projectId } = getFirebaseConfig();
  const fields = {};
  for (const [k, val] of Object.entries(data)) {
    if (val !== undefined) fields[k] = toFsValue(val);
  }
  const res = await fetch(`${fsBaseUrl(projectId)}/${collection}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Firestore POST ${collection} failed (${res.status}): ${txt}`);
  }
  return fromFsDoc(await res.json());
}

export async function fsQueryAudit(limit = 8) {
  const { projectId } = getFirebaseConfig();
  const res = await fetch(`${fsBaseUrl(projectId)}:runQuery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'mandilens_audit' }],
        orderBy: [{ field: { fieldPath: 'createdAtMs' }, direction: 'DESCENDING' }],
        limit,
      },
    }),
  });
  if (!res.ok) return [];
  const rows = await res.json();
  return rows
    .filter((r) => r.document)
    .map((r) => {
      const d = fromFsDoc(r.document);
      return {
        id: d._id,
        user_name: d.userName,
        action: d.action,
        details: d.details,
        created_at: d.createdAt,
      };
    });
}

export async function firebaseAuthCall(endpoint, body) {
  const { apiKey } = getFirebaseConfig();
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/${endpoint}?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = data?.error?.message || 'AUTH_FAILED';
    const err = new Error(code);
    err.code = code;
    throw err;
  }
  return data;
}

export async function refreshFirebaseToken(refreshToken) {
  const { apiKey } = getFirebaseConfig();
  const res = await fetch(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }).toString(),
  });
  if (!res.ok) return null;
  const data = await res.json();
  return {
    idToken: data.id_token,
    refreshToken: data.refresh_token,
    uid: data.user_id,
  };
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

export function buildCookieHeader(name, value, maxAgeSeconds, request) {
  const url = request?.url || '';
  const isHttps = url.startsWith('https://') || Boolean(process.env.VERCEL);
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

export function appendSessionCookies(headers, { uid, idToken, refreshToken, anon }, maxAgeSeconds, request) {
  headers.append('Set-Cookie', buildCookieHeader('mandilens_uid', uid, maxAgeSeconds, request));
  headers.append('Set-Cookie', buildCookieHeader('mandilens_it', idToken, maxAgeSeconds, request));
  headers.append('Set-Cookie', buildCookieHeader('mandilens_rt', refreshToken, maxAgeSeconds, request));
  headers.append('Set-Cookie', buildCookieHeader('mandilens_anon', anon ? '1' : '', anon ? maxAgeSeconds : 0, request));
}

export async function resolveAuthSession(request) {
  const cookies = parseCookies(request);
  const uid = cookies.mandilens_uid || '';
  const idToken = cookies.mandilens_it || '';
  const refreshToken = cookies.mandilens_rt || '';
  const isAnon = cookies.mandilens_anon === '1';
  if (!uid || !idToken) return null;

  if (!refreshToken) return { uid, idToken, refreshToken: '', isAnon, refreshed: false };

  // Verify token age / validity softly via lookup; refresh on failure
  try {
    await firebaseAuthCall('accounts:lookup', { idToken });
    return { uid, idToken, refreshToken, isAnon, refreshed: false };
  } catch {
    const next = await refreshFirebaseToken(refreshToken);
    if (!next) return null;
    return { uid: next.uid, idToken: next.idToken, refreshToken: next.refreshToken, isAnon, refreshed: true };
  }
}
