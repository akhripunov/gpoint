import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { AWARENESS_VERSION, awarenessSourceVersion, insertPrecomputedAwareness, parseVisualDescriptions } from './content-awareness.js';
import { SmartImportAnalyzer, SmartImportAnalysisError, smartImportEnabled } from './smart-import-ai.js';
import { channelHasImportConsent } from './smart-import-consent.js';
import { smartImportAuthorEvidence } from './smart-import-evidence.js';
import { deepSeekImageSafetyConfigured } from './smart-import-processor.js';
import { smartImportAnalysisBranch } from './smart-import-diagnostics.js';
import { imagePreview, videoFullFrames } from './smart-import-media.js';
import { mediaStorageForProvider } from './media-storage.js';
import { settleImportCall } from './smart-import-budget.js';

// A single OWNER-scoped historical batch. A changed publication set requires a new review.
const MANIFEST = '8007211bb74d52315302108ec322343ec693f976abd7ca11d3c95cc503d66c0b';
const TASK = 'ME-124-content-awareness-v1';
// Original batch-zero keys of the three settled, unrecorded ME-124 assets.
// The manifest and live consent checks still bind these to the approved set.
const RETRY_KEYS = new Set([
  'd202ddcfffdb396ad8ae89d65815c563494aac3b938c47f59e1ad1c13edea115',
  '12032f3c60753b2d7739a095dae2431a049f72570a824f3724473e86cab851ac',
  '9abe5f06215b51beda6b5a96f94bc7a47c0f16e8c93ab433f69265cb7cbebdc4'
]);
export const BACKFILL_CAP = 0.30;
export const CALL_RESERVE = 0.045;
const EVENT = 'SMART_IMPORT_AI_COST';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export function me124BatchKey(postId: string, assetId: string, sourceVersion: string, offset: number) {
  return sha(JSON.stringify([TASK, postId, assetId, sourceVersion, offset]));
}
export function me124RetryKey(originalBatchKey: string) {
  return sha(JSON.stringify([TASK, 'format-retry-v1', originalBatchKey]));
}
export function me124MayRetry(firstKey: string, previous: unknown, retryExists: boolean) {
  const meta = previous as { state?: unknown; actual?: unknown } | null;
  return RETRY_KEYS.has(firstKey) && meta?.state === 'SETTLED' && typeof meta.actual === 'number'
    && Number.isFinite(meta.actual) && meta.actual >= 0 && !retryExists;
}
export function me124LedgerSettled(events: { metadataJson: unknown }[]) {
  return events.every(e => (e.metadataJson as any)?.state === 'SETTLED');
}
type Row = { postId: string; mediaAssetId: string; media: { storageKey: string } };
export function me124Manifest(rows: Row[]) {
  const manifest = rows.map(r => [r.postId, r.mediaAssetId, sha(JSON.stringify([r.mediaAssetId, r.media.storageKey]))])
    .sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en'));
  return sha(JSON.stringify(manifest));
}
export function me124BudgetAllows(spent: number, dailySpent: number, daily: number, max: number) {
  return [spent, dailySpent, daily, max].every(Number.isFinite) && spent >= 0 && dailySpent >= 0
    && max >= CALL_RESERVE && spent + CALL_RESERVE <= BACKFILL_CAP && dailySpent + CALL_RESERVE <= daily;
}
// Restrict only this task's request to the documented low-price ZDR route.
// One input context (1,048,576 tokens) at $0.04/M plus 3,000 output at $0.60/M
// is below the reservation. No per-request or image charges are allowed.
export function me124CappedFetch(fetcher: typeof fetch): typeof fetch {
  return async (url, init) => {
    if (url !== 'https://openrouter.ai/api/v1/chat/completions' || typeof init?.body !== 'string') throw Error('invalid route');
    const body = JSON.parse(init.body);
    if (body.model !== 'deepseek/deepseek-v4.1-flash-1214' || body.provider?.only?.length !== 1
      || body.provider.only[0] !== 'fireworks' || body.provider.zdr !== true
      || body.provider.allow_fallbacks !== false || body.max_tokens !== 3000) throw Error('invalid route');
    body.provider.max_price = { prompt: 0.04, completion: 0.60, request: 0, image: 0 };
    return fetcher(url, { ...init, body: JSON.stringify(body) });
  };
}
async function liveScope(db: Prisma.TransactionClient) {
  const creator = await db.creator.findUnique({ where: { slug: 'kristina' }, include: { profile: true, telegramChannel: true } });
  if (!creator || creator.profile?.status !== 'APPROVED' || !creator.telegramChannel || creator.telegramChannel.importPaused)
    throw Error('scope unavailable');
  const channel = creator.telegramChannel;
  if (!await channelHasImportConsent(db, channel, true) || !(await smartImportAuthorEvidence(db, creator.id)).adult
    || await channelHasImportConsent(db, channel, true, true)) throw Error('scope authorization changed');
  const posts = await db.post.findMany({ where: { creatorId: creator.id, status: 'PUBLISHED' }, include: { media: { include: { media: true, awareness: true } } } });
  if (posts.length !== 7 || posts.some(p => p.source !== 'TELEGRAM_CHANNEL' || p.telegramChannelId !== channel.id
    || p.telegramSourceChatId !== channel.telegramChatId)) throw Error('publication scope changed');
  const rows = posts.flatMap(p => p.media);
  if (rows.length !== 9 || rows.filter(r => r.media.kind === 'IMAGE').length !== 8
    || rows.filter(r => r.media.kind === 'VIDEO').length !== 1
    || rows.some(r => r.media.creatorId !== creator.id || r.media.status !== 'READY')
    || me124Manifest(rows) !== MANIFEST) throw Error('media scope changed');
  return { creatorId: creator.id, rows };
}
async function reserve(db: PrismaClient, key: string, daily: number, max: number) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(684319215)`;
    await liveScope(tx);
    const previous = await tx.productEvent.findFirst({ where: { eventType: EVENT, entityType: TASK, entityId: key } });
    if (previous) throw Error('previous attempt requires review');
    const day = new Date().toISOString().slice(0, 10);
    const all = await tx.productEvent.findMany({ where: { eventType: EVENT, OR: [
      { entityType: TASK }, { createdAt: { gte: new Date(day + 'T00:00:00Z') } }
    ] }, select: { entityType: true, metadataJson: true, createdAt: true } });
    const legacy = await tx.smartImportJob.findMany({ where: { usage: { path: ['day'], equals: day } }, select: { usage: true } });
    const amount = (e: typeof all[number]) => Number((e.metadataJson as any)?.reserved ?? NaN);
    const spent = all.filter(e => e.entityType === TASK).reduce((n,e) => n + amount(e), 0);
    const today = all.filter(e => e.createdAt.toISOString().slice(0,10) === day).reduce((n,e) => n + amount(e), 0)
      + legacy.reduce((n,e) => n + ((e.usage as any)?.ledger ? 0 : Number((e.usage as any)?.reserved ?? 0)), 0);
    if (!me124BudgetAllows(spent, today, daily, max)) throw Error('budget exhausted');
    return (await tx.productEvent.create({ data: { eventType: EVENT, entityType: TASK, entityId: key,
      metadataJson: { day, reserved: CALL_RESERVE, state: 'RESERVED' } } })).id;
  }, { timeout: 15000 });
}
// Keep only bounded, application-defined diagnostic codes. The event's hashed
// entityId already binds the attempt to the asset and batch.
export async function me124RecordReview(tx: Prisma.TransactionClient, eventId: string, reason: string, issues?: Record<string, number>) {
  const event = await tx.productEvent.findUniqueOrThrow({ where: { id: eventId } });
  if (event.eventType !== EVENT || event.entityType !== TASK) throw Error('invalid review event');
  await tx.productEvent.update({ where: { id: eventId }, data: {
    metadataJson: { ...(event.metadataJson as Prisma.JsonObject), reviewReason: reason,
      ...(issues ? { descriptionIssues: issues } : {}) }
  } });
}
/** The canonical release publishes this status only after Runtime Verify.
 * Public GitHub evidence is read without credentials. A missing or ambiguous
 * status never authorizes processing.
 */
export async function me124VerifiedRelease(sha: string, fetcher: typeof fetch = fetch) {
  if (!/^[0-9a-f]{40}$/.test(sha)) return false;
  const get = async (path: string) => {
    const response = await fetcher('https://api.github.com/repos/akhripunov/gpoint/' + path, {
      redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' }
    });
    if (!response.ok) throw Error('release evidence unavailable');
    return await response.json() as any;
  };
  try {
    const deployments = await get('deployments?sha=' + sha + '&environment=production&per_page=20');
    const deployment = Array.isArray(deployments) ? deployments[0] : null;
    if (!deployment || !Number.isSafeInteger(deployment.id) || deployment.id <= 0 || deployment.sha !== sha
      || deployment.environment !== 'production' || deployment.task !== 'deploy'
      || deployment.production_environment !== true || deployment.transient_environment !== false
      || !/^[1-9][0-9]*$/.test(String(deployment.payload?.run_id ?? ''))
      || !/^[1-9][0-9]*$/.test(String(deployment.payload?.attempt ?? ''))) return false;
    const statuses = await get('deployments/' + deployment.id + '/statuses?per_page=1');
    const status = Array.isArray(statuses) ? statuses[0] : null;
    const url = typeof status?.environment_url === 'string' ? status.environment_url.replace(/\\u0026/g, '&') : '';
    const manifest = typeof status?.description === 'string'
      ? status.description.match(new RegExp('^Kamal success SHA ' + sha + ' manifest ([0-9a-f]{64})$'))?.[1] : null;
    return Boolean(status?.state === 'success' && status.environment === 'production' && manifest
      && status.log_url === 'https://github.com/akhripunov/gpoint/actions/runs/' + deployment.payload.run_id
      && url.startsWith('https://gpoint.one/#gpoint-manifest-sha256=' + manifest + '&')
      && url.split('&').includes('gpoint-core-source-sha=' + sha));
  } catch { return false; }
}
async function waitForMe124VerifiedRelease(sha: string) {
  if (!/^[0-9a-f]{40}$/.test(sha)) return false;
  for (let attempt = 0; attempt < 20; attempt++) {
    if (await me124VerifiedRelease(sha)) return true;
    if (attempt < 19) await new Promise(resolve => setTimeout(resolve, Math.min(120000, 15000 * 2 ** attempt)));
  }
  return false;
}
/** Runs once on the existing Smart Import scheduler after verified deployment.
 * Only the three explicitly selected settled attempts may be retried once.
 * Unknown outcomes and interrupted retries remain blocked.
 */
export async function runMe124Backfill(db: PrismaClient) {
  if (process.env.NODE_ENV !== 'production' || !smartImportEnabled() || !deepSeekImageSafetyConfigured()) return;
  if (!await waitForMe124VerifiedRelease(process.env.RELEASE_SHA ?? '')) throw Error('verified release unavailable');
  if (process.env.GPOINT_IMPORT_MODEL !== 'deepseek/deepseek-v4.1-flash-1214'
    || process.env.GPOINT_IMPORT_PROVIDER !== 'fireworks') throw Error('route changed');
  const daily = Number(process.env.GPOINT_IMPORT_DAILY_BUDGET_USD);
  const max = Number(process.env.GPOINT_IMPORT_MAX_CALL_USD);
  if (!me124BudgetAllows(0, 0, daily, max)) throw Error('budget unavailable');
  const scope = await liveScope(db);
  const pending = await db.productEvent.findMany({ where: { eventType: EVENT, entityType: TASK }, select: { metadataJson: true } });
  if (!me124LedgerSettled(pending)) throw Error('unresolved reservation');
  const analyzer = new SmartImportAnalyzer(process.env, me124CappedFetch(fetch));
  let review = 0;
  for (const row of scope.rows) {
    if (row.awareness.length) continue;
    const batchKey = (offset: number) => me124BatchKey(row.postId, row.mediaAssetId,
      awarenessSourceVersion(row.mediaAssetId, row.media.storageKey), offset);
    const firstKey = batchKey(0);
    const previous = await db.productEvent.findFirst({ where: { eventType: EVENT, entityType: TASK, entityId: firstKey }, select: { metadataJson: true } });
    const retryExists = Boolean(await db.productEvent.findFirst({ where: { eventType: EVENT, entityType: TASK, entityId: me124RetryKey(firstKey) }, select: { id: true } }));
    if (retryExists || (previous && !me124MayRetry(firstKey, previous.metadataJson, false))) { review++; continue; }
    const requestKey = (offset: number) => previous ? me124RetryKey(batchKey(offset)) : batchKey(offset);
    const bytes = await mediaStorageForProvider(row.media.storageProvider).readBytes(row.media.storageKey);
    const frames = row.media.kind === 'VIDEO' ? await videoFullFrames(bytes) : [await imagePreview(bytes)];
    // Identical frames need only one analysis; all distinct decoded frames remain covered.
    const distinct = [...new Map(frames.map(f => [sha(f.toString('base64')), f])).values()];
    const descriptions: { description: string; keywords: string[] }[] = [];
    let needsReview = false;
    for (let i = 0; i < distinct.length; i += 12) {
      const batch = distinct.slice(i, i + 12);
      const ids = batch.map((_, j) => String(i + j));
      const event = await reserve(db, requestKey(i), daily, max);
      let result: Awaited<ReturnType<SmartImportAnalyzer['analyze']>>;
      try { result = await analyzer.analyze(batch, '', ids, row.media.kind === 'VIDEO', true, true); }
      catch (error) {
        const reason = error instanceof SmartImportAnalysisError ? error.code : 'analysis-outcome-unknown';
        if (!(error instanceof SmartImportAnalysisError) || error.costUsd === undefined) {
          await db.$transaction(tx => me124RecordReview(tx, event, reason));
          throw Error('analysis outcome unknown');
        }
        const within = await db.$transaction(async tx => {
          const ok = await settleImportCall(tx, event, error.costUsd!);
          await me124RecordReview(tx, event, reason);
          return ok;
        });
        if (!within) throw Error('cost exceeded reservation');
        console.warn('ME124_BACKFILL_ASSET_REVIEW ' + error.code);
        needsReview = true;
        break;
      }
      const branch = smartImportAnalysisBranch(result.analysis, false);
      const parsed = parseVisualDescriptions(result.descriptions, ids);
      const within = await db.$transaction(async tx => {
        const ok = await settleImportCall(tx, event, result.costUsd);
        if (branch !== 'batch-accepted' || parsed.length !== ids.length) {
          await me124RecordReview(tx, event, branch !== 'batch-accepted' ? branch : 'descriptions-incomplete', result.descriptionIssues);
        }
        return ok;
      });
      if (!within) throw Error('cost exceeded reservation');
      if (branch !== 'batch-accepted' || parsed.length !== ids.length) {
        console.warn('ME124_BACKFILL_ASSET_REVIEW ' + (branch !== 'batch-accepted' ? branch : 'descriptions-incomplete'));
        needsReview = true;
        break;
      }
      descriptions.push(...parsed);
    }
    if (needsReview) { review++; continue; }
    const description = [...new Set(descriptions.map(d => d.description))].join(' ').slice(0, 400).trim();
    const keywords = [...new Set(descriptions.flatMap(d => d.keywords))].slice(0, 20);
    const inserted = await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(684319215)`;
      const live = await liveScope(tx);
      if (live.creatorId !== scope.creatorId) throw Error('scope changed');
      return insertPrecomputedAwareness(tx, { creatorId: scope.creatorId, postId: row.postId, mediaAssetId: row.mediaAssetId,
        sourceVersion: awarenessSourceVersion(row.mediaAssetId, row.media.storageKey), description, keywords,
        analyzerVersion: AWARENESS_VERSION });
    });
    if (!inserted) throw Error('insert requires review');
  }
  console.info(review ? 'ME124_BACKFILL_PARTIAL review=' + review : 'ME124_BACKFILL_COMPLETE');
}
