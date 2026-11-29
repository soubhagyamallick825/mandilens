import { ensureSeedState, getFirestoreDb, isDbConfigured } from '../lib/db.js';

export async function GET() {
  const dbConfigured = isDbConfigured();
  let dbConnected = false;
  let dbError = null;

  if (dbConfigured) {
    try {
      const db = getFirestoreDb();
      await ensureSeedState(db);
      dbConnected = true;
    } catch (err) {
      console.error('Health check Firestore error:', err);
      dbError = err?.message || 'Firestore connection failed';
    }
  }

  return Response.json({
    ok: true,
    service: 'MandiLens API',
    provider: 'firebase-firestore',
    projectId: process.env.FIREBASE_PROJECT_ID || 'mandilens-ps04-825',
    dbConfigured,
    dbConnected,
    dbError,
    timestamp: new Date().toISOString(),
  });
}
