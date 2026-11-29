import { DEFAULT_POOLS, ensureSchema, getSessionUser, getSql, isDbConfigured } from '../lib/db.js';

const BIDS = [
  ['Konkan Fresh Retail', 2560],
  ['GreenCart Foods', 2540],
  ['Sahyadri Agro Exports', 2520],
];
const CAP = 200;

function formatState(row) {
  return {
    pools: row.pools_json,
    deal: row.deal_json,
    tk: row.tk,
    s: row.milestone,
    bid: row.bid_confirmed,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}

export async function GET() {
  if (!isDbConfigured()) {
    return Response.json({ dbConfigured: false, state: null, activity: [] });
  }
  try {
    const sql = getSql();
    await ensureSchema(sql);
    const [rows, activity] = await Promise.all([
      sql`SELECT * FROM mandilens_state WHERE id = 1 LIMIT 1`,
      sql`
        SELECT id, user_name, action, details, created_at
        FROM mandilens_audit
        ORDER BY id DESC
        LIMIT 8
      `,
    ]);
    return Response.json({
      dbConfigured: true,
      state: rows[0] ? formatState(rows[0]) : null,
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
    const sessionUser = await getSessionUser(request, sql);
    const actorName = sessionUser?.name || 'Guest demo user';
    const actorId = sessionUser?.id || null;

    const currentRows = await sql`SELECT * FROM mandilens_state WHERE id = 1 LIMIT 1`;
    const cur = currentRows[0];
    let pools = structuredClone(cur.pools_json);
    let deal = cur.deal_json ? structuredClone(cur.deal_json) : null;
    let tk = cur.tk;
    let s = cur.milestone;
    let bid = cur.bid_confirmed;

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
      s = 0;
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
      s = Math.min(4, s + 1);
    } else if (action === 'reset_demo') {
      pools = structuredClone(DEFAULT_POOLS);
      deal = null;
      tk = 0;
      s = 0;
      bid = false;
    } else {
      return Response.json({ error: 'Unsupported state action.' }, { status: 400 });
    }

    const updated = await sql`
      UPDATE mandilens_state
      SET
        pools_json = ${JSON.stringify(pools)}::jsonb,
        deal_json = ${deal ? JSON.stringify(deal) : null}::jsonb,
        tk = ${tk},
        milestone = ${s},
        bid_confirmed = ${bid},
        updated_by = ${actorName},
        updated_at = NOW()
      WHERE id = 1
      RETURNING *
    `;

    await sql`
      INSERT INTO mandilens_audit (user_id, user_name, action, details)
      VALUES (${actorId}, ${actorName}, ${action}, ${JSON.stringify(body)}::jsonb)
    `;

    const activity = await sql`
      SELECT id, user_name, action, details, created_at
      FROM mandilens_audit
      ORDER BY id DESC
      LIMIT 8
    `;

    return Response.json({
      dbConfigured: true,
      state: formatState(updated[0]),
      activity,
    });
  } catch (err) {
    console.error('POST /api/state error:', err);
    return Response.json({ error: 'Failed to update platform state.' }, { status: 500 });
  }
}
