import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';

const redisUrl = process.env.REDIS_URL;
const smartImport = process.env.GPOINT_SMART_IMPORT_ENABLED === 'true' && process.env.GPOINT_IMPORT_SCOPE === 'consented-channels-v1';
if (!redisUrl) { console.error('REDIS_URL is required'); process.exitCode = 1; }
else if (smartImport) {
  const secret = process.env.GPOINT_SMART_IMPORT_WORKER_SECRET;
  const rawUrl = process.env.GPOINT_SMART_IMPORT_API_URL;
  let url: URL | undefined;
  try {
    const parsed = new URL(rawUrl ?? '');
    if ((parsed.protocol === 'https:' || (parsed.protocol === 'http:' && ['127.0.0.1','localhost','api','gpoint-core-api'].includes(parsed.hostname)))
      && !parsed.username && !parsed.password && !parsed.search && !parsed.hash && parsed.pathname.endsWith('/internal/smart-import/process')) url = parsed;
  } catch { /* fail closed */ }
  if (!secret || !url) { console.error('Smart import worker configuration missing'); process.exitCode = 1; }
  else {
    const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    const worker = new Worker('gpoint-smart-import', async job => {
      const response = await fetch(url!, { method: 'POST', headers: { 'content-type': 'application/json', 'x-gpoint-import-secret': secret },
        body: JSON.stringify({ id: job.data.id }), signal: AbortSignal.timeout(44 * 60_000), redirect: 'error' });
      if (!response.ok) throw Error('smart import API unavailable');
      return response.json();
    }, { connection, concurrency: Math.max(1, Math.min(4, Number(process.env.GPOINT_IMPORT_CONCURRENCY) || 1)) });
    worker.on('error', () => console.error('Smart import worker error'));
    const close = async () => { await worker.close(); await connection.quit(); };
    process.on('SIGTERM', () => { void close(); }); process.on('SIGINT', () => { void close(); });
  }
}

// Preserve the existing Core queue lifecycle when Smart Import is disabled.
if (redisUrl && !smartImport) {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  const queue = new Queue('gpoint', { connection });
  const close = async () => { await queue.close(); await connection.quit(); };
  process.on('SIGTERM', () => { void close(); }); process.on('SIGINT', () => { void close(); });
}
