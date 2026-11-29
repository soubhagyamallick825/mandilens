import {
  appendSessionCookies,
  DEFAULT_POOLS,
  firebaseAuthCall,
  fsAddDoc,
  fsGetDoc,
  fsQueryAudit,
  fsSetDoc,
  isDbConfigured,
  resolveAuthSession,
} from '../lib/db.js';

const BIDS = [
  ['Konkan Fresh Retail', 2560],
  ['GreenCart Foods', 2540],
  ['Sahyadri Agro Exports', 2520],
];
const CAP = 200;
const MAX_AGE = 60 * 60 * 24 * 30;

function defaultState() {
  return {
    pools: structuredClone(DEFAULT_POOLS),
    deal: null,
    tk: 0,
    milestone: 0,
    bid: false,
    updatedBy: 'Initial seed',
    updatedAt: new Date().toISOString(),
  };
}

export async function GET() {
  if (!isDbConfigured()) {
    return Response.json({ dbConfigured: false, state: null, activity: [] });
  }
  try {
    const [existing, activity] = await Promise.all([
      fsGetDoc('mandilens_state', 'current'),
      fsQueryAudit(8),
    ]);
    return Response.json({
      dbConfigured: true,
      state: existing || defaultState(),
      activity,
    });
  } catch (err) {
    console.error('GET /api/state error:', err);
    return Response.json({ error: 'Unable to load platform state.' }, { status: 500 });
  }
}

export async function POST(request) {
  if (!isDbConfigured()) {
    return Response.json(
      { error: 'Firebase database not connected yet.', code: 'DB_NOT_CONFIGURED' },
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
    let sess = await resolveAuthSession(request);
    let mintedAnon = false;
    if (!sess) {
      const anonAuth = await firebaseAuthCall('accounts:signUp', { returnSecureToken: true });
      sess = {
        uid: anonAuth.localId,
        idToken: anonAuth.idToken,
        refreshToken: anonAuth.refreshToken,
        isAnon: true,
        refreshed: true,
      };
      mintedAnon = true;
    }

    let actorName = 'Guest demo user';
    let actorId = null;
    if (!sess.isAnon) {
      const profile = await fsGetDoc('mandilens_users', sess.uid, sess.idToken);
      if (profile?.name) {
        actorName = profile.name;
        actorId = sess.uid;
      }
    }

    const cur = (await fsGetDoc('mandilens_state', 'current', sess.idToken)) || defaultState();
    let pools = structuredClone(cur.pools || DEFAULT_POOLS);
    let deal = cur.deal ? structuredClone(cur.deal) : null;
    let tk = Number(cur.tk || 0);
    let milestone = Number(cur.milestone || 0);
    let bid = Boolean(cur.bid);
    const action = String(body.action || '');

    if (action === 'contribute') {
      const grade = String(body.grade || 'Grade A');
      const qty = Number(body.qty || 0);
      if (!pools[grade] || !Number.isFinite(qty) || qty <= 0) {
        return Response.json({ error: 'Invalid pool contribution.' }, { status: 400 });
      }
      if (grade === 'Grade A' && deal) {
        return Response.json({ error: 'Grade A pool is already closed.' }, { status: 409 });
      }
      const left = Math.max(0, CAP - pools[grade].f);
      const add = Math.min(Math.round(qty), left);
      if (add <= 0) {
        return Response.json({ error: 'Pool is already full.' }, { status: 409 });
      }
      pools[grade] = {
        f: pools[grade].f + add,
        n: pools[grade].n + (pools[grade].mine === 0 ? 1 : 0),
        mine: pools[grade].mine + add,
      };
    } else if (action === 'confirm_bid') {
      bid = true;
    } else if (action === 'accept_bid') {
      const i = Number(body.index);
      if (!Number.isInteger(i) || !BIDS[i]) {
        return Response.json({ error: 'Invalid buyer bid index.' }, { status: 400 });
      }
      deal = {
        i,
        buyer: BIDS[i][0],
        price: BIDS[i][1],
        qty: pools['Grade A'].f,
        n: pools['Grade A'].n,
      };
      tk = 0;
      milestone = 0;
    } else if (action === 'book_trucks') {
      if (!deal) {
        return Response.json({ error: 'Accept a bid before booking trucks.' }, { status: 409 });
      }
      tk = 1;
    } else if (action === 'accept_load') {
      if (!deal || tk < 1) {
        return Response.json({ error: 'No freight request to accept.' }, { status: 409 });
      }
      tk = 2;
    } else if (action === 'advance_milestone') {
      if (!deal || tk < 2) {
        return Response.json({ error: 'Trucks must be accepted first.' }, { status: 409 });
      }
      milestone = Math.min(4, milestone + 1);
    } else if (action === 'reset_demo') {
      pools = structuredClone(DEFAULT_POOLS);
      deal = null;
      tk = 0;
      milestone = 0;
      bid = false;
    } else {
      return Response.json({ error: 'Unsupported state action.' }, { status: 400 });
    }

    const nowIso = new Date().toISOString();
    const updated = {
      pools,
      deal,
      tk,
      milestone,
      bid,
      updatedBy: actorName,
      updatedAt: nowIso,
    };

    await fsSetDoc('mandilens_state', 'current', updated, sess.idToken);
    await fsAddDoc(
      'mandilens_audit',
      {
        userId: actorId,
        userName: actorName,
        action,
        details: body,
        createdAtMs: Date.now(),
        createdAt: nowIso,
      },
      sess.idToken
    );

    const activity = await fsQueryAudit(8);
    const headers = new Headers();
    if (mintedAnon || sess.refreshed) {
      appendSessionCookies(headers, { ...sess, anon: sess.isAnon }, MAX_AGE, request);
    }
    return Response.json({ dbConfigured: true, state: updated, activity }, { headers });
  } catch (err) {
    console.error('POST /api/state error:', err);
    return Response.json({ error: 'Failed to update platform state.' }, { status: 500 });
  }
}
