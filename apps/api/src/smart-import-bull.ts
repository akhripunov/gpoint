import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { preflightApproved } from './smart-import-queue.js';
import { mediaStorageFromEnv } from './media-storage.js';
let queue: Queue | undefined;
export function smartImportQueue() {
  if (!process.env.REDIS_URL) throw Error('import queue unavailable');
  queue ??= new Queue('gpoint-smart-import', { connection: new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false }) });
  return queue;
}
let lastCleanup = 0;
/** Reconcile durable upload journals only after all processing leases have expired. */
async function reconcileStagedMedia(db: any) {
  const jobs: any[] = await db.$queryRaw`SELECT * FROM "SmartImportJob" WHERE state <> 'PROCESSING'
    AND "updatedAt" < ${new Date(Date.now() - 60 * 60_000)}
    AND (jsonb_array_length(COALESCE(result->'stagedKeys', '[]'::jsonb)) > 0
      OR jsonb_array_length(COALESCE(result->'obsoleteAssetIds', '[]'::jsonb)) > 0)
    ORDER BY "updatedAt" ASC LIMIT 100`;
  const storage = mediaStorageFromEnv();
  for (const job of jobs) {
    const result = job.result ?? {};
    const keys: string[] = Array.isArray(result.stagedKeys) ? result.stagedKeys : [];
    const assetIds: string[] = Array.isArray(result.obsoleteAssetIds) ? result.obsoleteAssetIds : [];
    for (const key of keys.filter(k => /^telegram\/smart\/[a-f0-9-]+\/(image|video)$/.test(k))) {
      if (!await db.mediaAsset.findFirst({ where: { storageKey: key }, select: { id: true } })) await storage.delete(key);
    }
    for (const id of assetIds) {
      const asset = await db.mediaAsset.findFirst({ where: { id, storageKey: { startsWith: 'telegram/smart/' }, postMedia: { none: {} } } });
      if (!asset) continue;
      const references = await Promise.all([
        db.creatorProfile.count({ where: { OR: [{ avatarMediaId: id }, { coverMediaId: id }] } }),
        db.telegramChannel.count({ where: { avatarMediaId: id } }),
      ]);
      if (references.some(Boolean)) continue;
      // Remove the unreferenced database row first. FK constraints protect concurrent attachments.
      // Keep the storage key in the journal until deletion succeeds.
      const removed = await db.$transaction(async (tx: any) => {
        await tx.smartImportJob.update({ where: { id: job.id }, data: { result: { ...result,
          stagedKeys: [...keys, asset.storageKey], obsoleteAssetIds: assetIds.filter(x => x !== id) } } });
        return tx.mediaAsset.deleteMany({ where: { id, postMedia: { none: {} } } });
      });
      if (removed.count) {
        keys.push(asset.storageKey);
        await storage.delete(asset.storageKey);
      }
    }
    if (keys.length || assetIds.length) await db.smartImportJob.updateMany({ where: { id: job.id, updatedAt: job.updatedAt },
      data: { result: { ...result, stagedKeys: [], obsoleteAssetIds: [] } } });
  }
}
export async function scheduleSmartImport(db: any) {
  await db.smartImportJob.updateMany({ where: { state: 'PROCESSING', leaseUntil: { lte: new Date() } }, data: { state: 'RETRY', leaseUntil: null, nextAttemptAt: new Date(), reason: 'lease-expired' } });
  // A local preflight may arrive after intake. Only resume never-attempted, exact revisions.
  const waiting = await db.smartImportJob.findMany({ where: { state: 'REVIEW', reason: 'local-preflight-required' }, take: 100 });
  for (const job of waiting) {
    if (job.payload?.message_id && preflightApproved(job, job.payload))
      await db.smartImportJob.updateMany({ where: { id: job.id, state: 'REVIEW', reason: 'local-preflight-required' },
        data: { state: 'QUEUED', nextAttemptAt: new Date(), reason: null } });
  }
  // Expire only new import staging payloads. Published posts are never deleted.
  if (Date.now() - lastCleanup > 3600_000) {
    await reconcileStagedMedia(db);
    await db.smartImportJob.updateMany({ where: { state: { in: ['REVIEW','SKIPPED','DONE'] }, updatedAt: { lt: new Date(Date.now() - 7 * 86400_000) } }, data: { payload: {} } });
    lastCleanup = Date.now();
  }
  const jobs = await db.smartImportJob.findMany({ where: { state: { in: ['QUEUED','RETRY'] }, nextAttemptAt: { lte: new Date() } }, take: 100, orderBy: { createdAt: 'asc' } });
  for (const job of jobs) await smartImportQueue().add('process', { id: job.id }, { jobId: job.id, attempts: 4, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: true, removeOnFail: true });
}
