import { ensureSchema, getSql, isDbConfigured } from '../lib/db.js';

export async function GET() {
  const dbConfigured = isDbConfigured();
  let dbConnected = false;
  let dbError = null;

  if (dbConfigured) {
    try {
      const sql = getSql();
      await ensureSchema(sql);
      await sql`SELECT 1`;
      dbConnected = true;
    } catch (err) {
      console.error('Health check DB error:', err);
      dbError = err?.message || 'Database connection failed';
    }
  }

  return Response.json({
    ok: true,
    service: 'MandiLens API',
    dbConfigured,
    dbConnected,
    dbError,
    timestamp: new Date().toISOString(),
  });
}
