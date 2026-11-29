import { fsBaseUrl, getFirebaseConfig, isDbConfigured } from '../lib/db.js';

export async function GET() {
  const dbConfigured = isDbConfigured();
  const { projectId } = getFirebaseConfig();
  let dbConnected = false;
  let dbError = null;

  if (dbConfigured) {
    try {
      const res = await fetch(`${fsBaseUrl(projectId)}/mandilens_state/current`);
      if (res.ok || res.status === 404) {
        dbConnected = true;
      } else {
        const txt = await res.text();
        dbError = `Firestore HTTP ${res.status}: ${txt.slice(0, 140)}`;
      }
    } catch (err) {
      console.error('Health check Firestore error:', err);
      dbError = err?.message || 'Firestore connection failed';
    }
  }

  return Response.json({
    ok: true,
    service: 'MandiLens API',
    provider: 'firebase-firestore',
    projectId: projectId || 'mandilens-ps04-825',
    dbConfigured,
    dbConnected,
    dbError,
    timestamp: new Date().toISOString(),
  });
}
