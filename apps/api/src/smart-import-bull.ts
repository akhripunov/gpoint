import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { preflightApproved } from './smart-import-queue.js';
import { smartImportAuthorEvidence } from './smart-import-evidence.js';
import { channelHasImportConsent, recoverConnectionConsent } from './smart-import-consent.js';
import { mediaStorageFromEnv } from './media-storage.js';
let queue: Queue | undefined;
export function smartImportQueue() {
  if (!process.env.REDIS_URL) throw Error('import queue unavailable');
  queue ??= new Queue('gpoint-smart-import', { connection: new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false }) });
  return queue;
}
let lastCleanup = 0;
const ownedStagingKey = (key: string) => /^telegram\/smart\/[a-f0-9-]+\/(image|video)$/.test(key)
  || /^telegram\/[^/]+\/[^/]+\/\d+\/[a-f0-9-]{36}\/(image|video)$/.test(key);
/** Reconcile durable upload journals only after all processing leases have expired. */
export async function reconcileStagedMedia(db: any) {
  const jobs: any[] = await db.$queryRaw`SELECT * FROM "SmartImportJob" WHERE state <> 'PROCESSING'
    AND "updatedAt" < ${new Date(Date.now() - 60 * 60_000)}
    AND (jsonb_array_length(COALESCE(result->'stagedKeys', '[]'::jsonb)) > 0
      OR jsonb_array_length(COALESCE(result->'obsoleteAssetIds', '[]'::jsonb)) > 0)
    ORDER BY "updatedAt" ASC LIMIT 100`;
  if (!jobs.length) return;
  const storage = mediaStorageFromEnv();
  for (const job of jobs) {
    // Serialize journal changes with other cleaners. A removed row's key is
    // durably retained until storage confirms deletion.
    const keys: string[] = await db.$transaction(async (tx: any) => {
      await tx.$queryRaw`SELECT "id" FROM "SmartImportJob" WHERE "id" = ${job.id} FOR UPDATE`;
      const current = await tx.smartImportJob.findUnique({ where: { id: job.id } });
      if (!current || current.state === 'PROCESSING') return [];
      const result = current.result ?? {};
      const staged: string[] = Array.isArray(result.stagedKeys) ? [...result.stagedKeys] : [];
      const remaining: string[] = [];
      for (const id of Array.isArray(result.obsoleteAssetIds) ? result.obsoleteAssetIds : []) {
        await tx.$queryRaw`SELECT "id" FROM "MediaAsset" WHERE "id" = ${id} FOR UPDATE`;
        const asset = await tx.mediaAsset.findUnique({ where: { id } });
        if (!asset || !ownedStagingKey(asset.storageKey)) continue;
        const refs = await Promise.all([
          tx.postMedia.count({ where: { mediaAssetId: id } }),
          tx.creatorProfile.count({ where: { OR: [{ avatarMediaId: id }, { coverMediaId: id }] } }),
          tx.telegramChannel.count({ where: { avatarMediaId: id } }),
        ]);
        if (refs.some(Boolean)) { remaining.push(id); continue; }
        staged.push(asset.storageKey);
        await tx.mediaAsset.delete({ where: { id } });
      }
      await tx.smartImportJob.update({ where: { id: job.id }, data: { result: { ...result, stagedKeys: [...new Set(staged)], obsoleteAssetIds: remaining } } });
      return [...new Set(staged)];
    });
    for (const key of keys) {
      if (!ownedStagingKey(key)) continue;
      // Other publications may still reference this asset. Never delete it.
      if (await db.mediaAsset.findFirst({ where: { storageKey: key }, select: { id: true } })) continue;
      await storage.delete(key);
      await db.$transaction(async (tx: any) => {
        await tx.$queryRaw`SELECT "id" FROM "SmartImportJob" WHERE "id" = ${job.id} FOR UPDATE`;
        const current = await tx.smartImportJob.findUnique({ where: { id: job.id } });
        if (!current || current.state === 'PROCESSING') return;
        const result = current.result ?? {};
        await tx.smartImportJob.update({ where: { id: job.id }, data: { result: { ...result,
          stagedKeys: (result.stagedKeys ?? []).filter((k: string) => k !== key) } } });
      });
    }
  }
}
/** Resume a pre-analysis consent hold after the same channel reconnects.
 * A fresh, explicit grant is required. Never replay a paid or superseded job. */
export async function resumeReconnectedImport(db: any, job: any) {
  return db.$transaction(async (tx: any) => {
    await tx.$queryRaw`SELECT "id" FROM "TelegramChannel" WHERE "id" = ${job.channelId} FOR UPDATE`;
    const channel = await tx.telegramChannel.findUnique({ where: { id: job.channelId } });
    if (!channel || channel.status !== 'CONNECTED' || !channel.connectedAt
      || channel.telegramChatId !== job.chatId || !await channelHasImportConsent(tx, channel)) return false;
    await tx.$queryRaw`SELECT "id" FROM "SmartImportJob" WHERE "id" = ${job.id} FOR UPDATE`;
    const current = await tx.smartImportJob.findUnique({ where: { id: job.id } });
    if (!current || current.channelId !== channel.id || current.chatId !== channel.telegramChatId
      || current.archivedAt || current.state !== 'REVIEW' || current.reason !== 'channel-consent-required') return false;
    const result = current.result ?? {};
    const previousConnectedAt = typeof result.connectedAt === 'string' ? Date.parse(result.connectedAt) : NaN;
    if (!Number.isFinite(previousConnectedAt) || previousConnectedAt >= channel.connectedAt.getTime()
      || result.analysisCheckpoint || result.postId || result.stagedKeys?.length || current.usage != null) return false;
    // The durable budget journal is authoritative even if a job's usage was lost.
    if (await tx.productEvent.findFirst({ where: { eventType: 'SMART_IMPORT_AI_COST', entityType: 'SMART_IMPORT_JOB', entityId: current.id } })) return false;
    const message = current.payload as any;
    if (!message?.message_id || message.message_id !== current.messageId || String(message.chat?.id) !== current.chatId) return false;
    const newer = await tx.smartImportJob.findFirst({ where: { channelId: current.channelId, chatId: current.chatId,
      messageId: current.messageId, createdAt: { gt: current.createdAt } } });
    if (newer) return false;
    if (!(await smartImportAuthorEvidence(tx, channel.creatorId)).adult) return false;
    const updated = await tx.smartImportJob.updateMany({ where: { id: current.id, state: 'REVIEW', reason: 'channel-consent-required' },
      data: { state: 'QUEUED', reason: null, nextAttemptAt: new Date(), leaseUntil: null,
        result: { ...result, previousConnectedAt: result.connectedAt, connectedAt: channel.connectedAt.toISOString() } } });
    return updated.count === 1;
  });
}
export async function scheduleSmartImport(db: any) {
  await db.smartImportJob.updateMany({ where: { state: 'PROCESSING', leaseUntil: { lte: new Date() } }, data: { state: 'RETRY', leaseUntil: null, nextAttemptAt: new Date(), reason: 'lease-expired' } });
  // Resume waiting jobs once the connected owner has completed entry age confirmation.
  const waiting = await db.smartImportJob.findMany({ where: { state: 'REVIEW', archivedAt: null, reason: { in: ['channel-consent-required', 'author-age-required'] } }, take: 100 });
  for (const job of waiting) {
    const channel = await db.telegramChannel.findUnique({ where: { id: job.channelId } });
    if (!channel) continue;
    if (channel.connectedAt?.toISOString() !== job.result?.connectedAt) {
      if (job.reason === 'channel-consent-required') await resumeReconnectedImport(db, job);
      continue;
    }
    if (job.reason === 'channel-consent-required' && !await channelHasImportConsent(db, channel)) {
      await db.$transaction(async (tx: any) => {
        await tx.$queryRaw`SELECT "id" FROM "TelegramChannel" WHERE "id" = ${channel.id} FOR UPDATE`;
        const current = await tx.telegramChannel.findUnique({ where: { id: channel.id } });
        if (current && current.creatorId === channel.creatorId && current.telegramChatId === channel.telegramChatId
          && current.connectedAt?.getTime() === channel.connectedAt?.getTime() && !await channelHasImportConsent(tx, current))
          await recoverConnectionConsent(tx, current);
      });
    }
    if (await channelHasImportConsent(db, channel) && (await smartImportAuthorEvidence(db, channel.creatorId)).adult)
      await db.smartImportJob.updateMany({ where: { id: job.id, state: 'REVIEW', archivedAt: null, reason: job.reason },
        data: { state: 'QUEUED', nextAttemptAt: new Date(), reason: null } });
  }
  // Expire only new import staging payloads. Published posts are never deleted.
  if (Date.now() - lastCleanup > 3600_000) {
    await db.smartImportJob.updateMany({ where: { state: { in: ['REVIEW','SKIPPED','DONE'] }, updatedAt: { lt: new Date(Date.now() - 7 * 86400_000) } }, data: { payload: {} } });
    lastCleanup = Date.now();
  }
  const jobs = await db.smartImportJob.findMany({ where: { state: { in: ['QUEUED','RETRY'] }, archivedAt: null, nextAttemptAt: { lte: new Date() } }, take: 100, orderBy: { createdAt: 'asc' } });
  for (const job of jobs) await smartImportQueue().add('process', { id: job.id }, { jobId: job.id, attempts: 4, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: true, removeOnFail: true });
}
