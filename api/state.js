import {
  DEFAULT_POOLS,
  ensureSeedState,
  getFirestoreDb,
  getSessionUser,
  isDbConfigured,
} from '../lib/db.js';

const BIDS = [
  ['Konkan Fresh Retail', 2560],
  ['GreenCart Foods', 2540],
  ['Sahyadri Agro Exports', 2520],
];
const CAP = 200;

async function fetchActivity(db) {
  const snap = await db
    .collection('mandilens_audit')
    .orderBy('createdAtMs', 'desc')
    .limit(8)
    .get();
  return snap.docs.map((doc) => {
    const d = doc.data();
    return {
      id: doc.id,
      user_name: d.userName,
      action: d.action,
      details: d.details,
      created_at: d.createdAt,
    };
  });
}

export async function GET() {
  if (!isDbConfigured()) {
    return Response.json({ dbConfigured: false, state: null, activity: [] });
  }
  try {
    const db = getFirestoreDb();
    const [state, activity] = await Promise.all([ensureSeedState(db), fetchActivity(db)]);
    return Response.json({
      dbConfigured: true,
      state,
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
    const sessionUser = await getSessionUser(request, db);
    const actorName = sessionUser?.name || 'Guest demo user';
    const actorId = sessionUser?.id || null;
    const action = String(body.action || '');
    const stateRef = db.collection('mandilens_state').doc('current');

    const nextState = await db.runTransaction(async (tx) => {
      const snap = await tx.get(stateRef);
      const cur = snap.exists
        ? snap.data()
        : {
            pools: structuredClone(DEFAULT_POOLS),
            deal: null,
            tk: 0,
            milestone: 0,
            bid: false,
          };

      let pools = structuredClone(cur.pools || DEFAULT_POOLS);
      let deal = cur.deal ? structuredClone(cur.deal) : null;
      let tk = cur.tk || 0;
      let milestone = cur.milestone || 0;
      let bid = Boolean(cur.bid);

      if (action === 'contribute') {
        const grade = String(body.grade || 'Grade A');
        const qty = Number(body.qty || 0);
        if (!pools[grade] || !Number.isFinite(qty) || qty <= 0) {
          throw { status: 400, message: 'Invalid pool contribution.' };
        }
        if (grade === 'Grade A' && deal) {
          throw { status: 409, message: 'Grade A pool is already closed.' };
        }
        const left = Math.max(0, CAP - pools[grade].f);
        const add = Math.min(Math.round(qty), left);
        if (add <= 0) {
          throw { status: 409, message: 'Pool is already full.' };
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
          throw { status: 400, message: 'Invalid buyer bid index.' };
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
          throw { status: 409, message: 'Accept a bid before booking trucks.' };
        }
        tk = 1;
      } else if (action === 'accept_load') {
        if (!deal || tk < 1) {
          throw { status: 409, message: 'No freight request to accept.' };
        }
        tk = 2;
      } else if (action === 'advance_milestone') {
        if (!deal || tk < 2) {
          throw { status: 409, message: 'Trucks must be accepted first.' };
        }
        milestone = Math.min(4, milestone + 1);
      } else if (action === 'reset_demo') {
        pools = structuredClone(DEFAULT_POOLS);
        deal = null;
        tk = 0;
        milestone = 0;
        bid = false;
      } else {
        throw { status: 400, message: 'Unsupported state action.' };
      }

      const updated = {
        pools,
        deal,
        tk,
        milestone,
        bid,
        updatedBy: actorName,
        updatedAt: new Date().toISOString(),
      };
      tx.set(stateRef, updated);
      return updated;
    });

    await db.collection('mandilens_audit').add({
      userId: actorId,
      userName: actorName,
      action,
      details: body,
      createdAtMs: Date.now(),
      createdAt: new Date().toISOString(),
    });

    const activity = await fetchActivity(db);
    return Response.json({
      dbConfigured: true,
      state: nextState,
      activity,
    });
  } catch (err) {
    if (err?.status && err?.message) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    console.error('POST /api/state error:', err);
    return Response.json({ error: 'Failed to update platform state.' }, { status: 500 });
  }
}
