import { AWARENESS_VERSION, awarenessSourceVersion, awarenessTerms, parseVisualDescriptions, type VisualDescription } from './content-awareness.js';
import { lockPost, ownerRemovedPost } from './owner-post-removal.js';
import { PrismaClient } from '@prisma/client';
import { randomUUID, createHash } from 'node:crypto';
import { SmartImportAnalysisError, SmartImportAnalyzer, smartImportEnabled } from './smart-import-ai.js';
import { downloadImportMedia, imagePreview, videoFullFrames, UnsupportedVideoError } from './smart-import-media.js';
import { containsPrivateText, eligibleMessage, privateAnalysisText } from './smart-import-queue.js';
import { automaticImportEnabled, automaticPublicationDecision } from './smart-import-publication.js';
import { channelHasImportConsent } from './smart-import-consent.js';
import { smartImportAuthorEvidence } from './smart-import-evidence.js';
import { mediaStorageFromEnv } from './media-storage.js';
import { inspectImage } from './media-metadata.js';
import { reserveImportCall, settleImportCall } from './smart-import-budget.js';
import { contentPolicyV3, type ContentAnalysis } from './content-policy/index.js';
import { smartImportAnalysisBranch, smartImportDecisionDiagnostic, smartImportValidationDiagnostic } from './smart-import-diagnostics.js';
import type { TelegramChannelPost } from './telegram-ingestion.js';

const db = new PrismaClient();
export function privateBunnyStorageConfigured(env: NodeJS.ProcessEnv) {
  try {
    const storage = new URL(env.S3_ENDPOINT ?? '');
    const cdn = new URL(env.S3_PUBLIC_BASE_URL ?? '');
    return env.MEDIA_STORAGE_PROVIDER === 's3' && storage.protocol === 'https:'
      && (storage.hostname === 'storage.bunnycdn.com' || storage.hostname.endsWith('.storage.bunnycdn.com'))
      && !storage.username && !storage.password && cdn.protocol === 'https:' && cdn.pathname === '/'
      && !cdn.username && !cdn.password && !cdn.search && !cdn.hash && !cdn.port
      && Boolean(env.BUNNY_CDN_TOKEN_KEY?.trim());
  } catch { return false; }
}
export function deepSeekImageSafetyConfigured(env: NodeJS.ProcessEnv = process.env) {
  return env.GPOINT_IMPORT_IMAGE_SAFETY_POLICY_APPROVED === 'true'
    && env.GPOINT_IMPORT_SAFETY_MODE === 'deepseek-policy-v1'
    && env.GPOINT_IMPORT_STRICT_ZDR_CONFIRMED === 'true';
}
export async function processSmartImport(id: string, deps: {
  analyze?: SmartImportAnalyzer['analyze']; download?: typeof downloadImportMedia; frames?: typeof videoFullFrames;
} = {}) {
  if (!smartImportEnabled()) return { status: 'DISABLED' };
  const initial = await db.smartImportJob.findUnique({ where: { id } });
  if (!initial || initial.archivedAt || !['QUEUED','RETRY'].includes(initial.state)) return { status: 'IGNORED' };
  const group = await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${initial.channelId + ':' + initial.chatId + ':' + (initial.groupId ?? initial.messageId)}))`;
    const rows = await tx.smartImportJob.findMany({ where: { channelId: initial.channelId, chatId: initial.chatId,
      ...(initial.groupId ? { groupId: initial.groupId } : { messageId: initial.messageId, groupId: null })
    }, orderBy: [{ messageId: 'asc' }, { createdAt: 'desc' }] });
    if (!rows.length || rows.some(r => r.archivedAt)) return [];
    const latest = rows.filter((r,i) => rows.findIndex(x => x.messageId === r.messageId) === i);
    const pending = latest.filter(r => ['QUEUED','RETRY'].includes(r.state));
    if (!pending.length || latest.some(r => ['PROCESSING','REVIEW'].includes(r.state)) || pending.some(r => r.nextAttemptAt > new Date())) return [];
    if (initial.groupId && latest.some(r => r.state === 'SKIPPED')) {
      await tx.smartImportJob.updateMany({ where: { id: { in: pending.map(r => r.id) } },
        data: { state: 'REVIEW', reason: 'album-part-excluded', leaseUntil: null } });
      return [];
    }
    if (pending.some(r => (r.usage as any)?.attempted)) {
      await tx.smartImportJob.updateMany({ where: { id: { in: pending.map(r => r.id) } }, data: { state: 'REVIEW', reason: 'previous-ai-attempt', leaseUntil: null } });
      return [];
    }
    const stale = rows.filter(r => !latest.some(x => x.id === r.id) && ['QUEUED','RETRY'].includes(r.state));
    if (stale.length) await tx.smartImportJob.updateMany({ where: { id: { in: stale.map(r => r.id) } }, data: { state: 'SKIPPED', reason: 'superseded', payload: {} } });
    const attempts = Math.max(...pending.map(r => r.attempts)) + 1;
    await tx.smartImportJob.updateMany({ where: { id: { in: pending.map(r => r.id) } }, data: { state: 'PROCESSING', leaseUntil: new Date(Date.now()+45*60000), attempts } });
    return { pending: pending.map(r => ({ ...r, attempts: attempts - 1 })),
      members: latest.filter(r => r.state !== 'SKIPPED') };
  });
  if (Array.isArray(group)) return { status: 'BUSY' };
  const { pending, members } = group;
  const ids = pending.map(r => r.id);
  const attempt = pending[0].attempts + 1;
  const finish = async (state: string, reason: string, settledJobId?: string) => {
    await db.$transaction(async tx => {
      for (const id of ids) {
        const job = await tx.smartImportJob.findFirst({ where: { id, state: 'PROCESSING', attempts: attempt } });
        if (!job) continue;
        await tx.smartImportJob.updateMany({ where: { id, state: 'PROCESSING', attempts: attempt },
          data: { state, reason, leaseUntil: null, result: { ...(job.result as object ?? {}), analysisCheckpoint: null },
            ...(id === settledJobId ? { usage: { ledger: true, attempted: false } } : {}),
            ...(!['RETRY','REVIEW'].includes(state) ? { payload: {} } : {}) } });
      }
    });
    return { status: state };
  };
  const uploaded: string[] = [];
  try {
    const storage = mediaStorageFromEnv();
    const channel = await db.telegramChannel.findUnique({ where: { id: initial.channelId } });
    const messages = members.map(r => r.payload as unknown as TelegramChannelPost);
    if (messages.some(m => !m?.message_id || !m.chat)) return finish('REVIEW','album-reconciliation-required');
    if (!channel || !channel.connectedAt || channel.telegramChatId !== initial.chatId
      || members.some(j => (j.result as any)?.connectedAt !== channel.connectedAt?.toISOString())
      || messages.some(m => !eligibleMessage(m, channel))) return finish('SKIPPED','channel-or-settings');
    const extended = messages.some(m => !!m.video);
    const fullScope = await channelHasImportConsent(db, channel, true, true);
    const channelAuthorized = await channelHasImportConsent(db, channel, extended);
    const broadChannelRights = await channelHasImportConsent(db, channel, true);
    // Channel connection declares the owner’s rights; publication safety remains independent.
    if (!channelAuthorized) return finish('REVIEW','channel-consent-required');
    const authorEvidence = await smartImportAuthorEvidence(db, channel.creatorId);
    if (!authorEvidence.adult) return finish('REVIEW','author-age-required');
    if (!deepSeekImageSafetyConfigured()) return finish('REVIEW','safety-unavailable');
    if (members.length > 10) return finish('REVIEW','album-too-large');
    if (messages.some(m => containsPrivateText(m.caption ?? m.text ?? ''))) return finish('REVIEW','private-data-screen');
    if (process.env.NODE_ENV === 'production' && !privateBunnyStorageConfigured(process.env))
      throw Error('private storage required');
    const media: { message: TelegramChannelPost; bytes: Buffer; mime: string }[] = [];
    const frames: Buffer[] = []; const frameIds: string[] = []; let previewBytes = 0;
    for (const m of messages) {
      if (!m.video && !m.photo?.length) continue;
      const bytes = await (deps.download ?? downloadImportMedia)(m);
      const video = Boolean(m.video);
      const samples = video ? await (deps.frames ?? videoFullFrames)(bytes) : [await imagePreview(bytes)];
      previewBytes += samples.reduce((n, b) => n + b.length, 0);
      if (!samples.length || frames.length + samples.length > 3600 || previewBytes > 256 * 1024 * 1024) return finish('REVIEW','frame-limit');
      for (const [i, frame] of samples.entries()) { frames.push(frame); frameIds.push(m.message_id + ':' + i); }
      media.push({ message: m, bytes, mime: video ? 'video/mp4' : 'image/jpeg' });
    }
    const captionMessages = messages.filter(m => (m.caption ?? m.text ?? '').trim());
    const source = captionMessages.map(m => m.caption ?? m.text ?? '').join('\n');
    const sourceForAnalysis = captionMessages.map(privateAnalysisText).filter(Boolean).join('\n');
    if (!media.length || !frames.length) return finish('SKIPPED','media-required');
    const max = Number(process.env.GPOINT_IMPORT_MAX_CALL_USD);
    const daily = Number(process.env.GPOINT_IMPORT_DAILY_BUDGET_USD);
    if (!(Number.isFinite(max) && max > 0 && Number.isFinite(daily) && daily >= max)) throw Error('budget unavailable');
    const hasVideo = media.some(m => m.mime === 'video/mp4');
    const plan = createHash('sha256').update(JSON.stringify([members.map(m => m.version), frameIds, sourceForAnalysis,
      process.env.GPOINT_IMPORT_MODEL, process.env.GPOINT_IMPORT_PROVIDER, contentPolicyV3.promptVersion, authorEvidence.ageEvidence, fullScope, broadChannelRights, 'full-frames-v1']));
    for (const frame of frames) plan.update(createHash('sha256').update(frame).digest());
    const planHash = plan.digest('hex');
    const checkpoint = (pending[0].result as any)?.analysisCheckpoint;
    if (checkpoint && checkpoint.planHash !== planHash) return finish('REVIEW','analysis-plan-changed');
    let offset = checkpoint?.offset ?? 0;
    let combined: ContentAnalysis | undefined = checkpoint?.analysis;
    const descriptions: VisualDescription[] = parseVisualDescriptions(checkpoint?.descriptions, frameIds);
    const total = Math.max(1, Math.ceil(frames.length / 12));
    if (!Number.isInteger(offset) || offset < 0 || offset > total || (offset > 0 && !combined)) throw Error('invalid checkpoint');
    const analyzer = deps.analyze ?? new SmartImportAnalyzer().analyze.bind(new SmartImportAnalyzer());
    const pause = async (reason: string, delay: number) => {
      await db.smartImportJob.updateMany({ where: { id: { in: ids }, state: 'PROCESSING', attempts: attempt },
        data: { state: 'RETRY', reason, leaseUntil: null, nextAttemptAt: new Date(Date.now()+delay) } });
      return { status: reason === 'budget-paused' ? 'BUDGET_PAUSED' : 'CHECKPOINTED' };
    };
    for (let calls = 0; offset < total && calls < 4; calls++) {
      const reservation = await db.$transaction(async tx => {
        await tx.$queryRaw`SELECT "id" FROM "TelegramChannel" WHERE "id" = ${channel.id} FOR UPDATE`;
        const live = await tx.telegramChannel.findUnique({ where: { id: channel.id } });
        const liveEvidence = live ? await smartImportAuthorEvidence(tx, live.creatorId) : null;
        if (!live || live.connectedAt?.getTime() !== channel.connectedAt?.getTime() || live.creatorId !== channel.creatorId
          || live.telegramChatId !== initial.chatId || messages.some(m => !eligibleMessage(m, live))
          || !await channelHasImportConsent(tx, live, extended || broadChannelRights, fullScope) || !liveEvidence?.adult || liveEvidence.ageEvidence !== authorEvidence.ageEvidence
          || !deepSeekImageSafetyConfigured()) throw Error('authorization changed');
        const newer = await tx.smartImportJob.findFirst({ where: { channelId: channel.id, chatId: initial.chatId,
          ...(initial.groupId ? { groupId: initial.groupId } : { messageId: initial.messageId }),
          createdAt: { gt: new Date(Math.max(...members.map(m => m.createdAt.getTime()))) }, id: { notIn: members.map(m => m.id) } } });
        if (newer) throw Error('source revision changed');
        return reserveImportCall(tx, ids[0], attempt, max, daily, offset);
      });
      if (!reservation) { const midnight = new Date(); midnight.setUTCHours(24, 0, 0, 0); return pause('budget-paused', Math.max(60000, midnight.getTime()-Date.now())); }
      const start = offset * 12;
      const batchText = offset === 0 ? sourceForAnalysis : '';
      let response: { analysis: ContentAnalysis; costUsd: number; descriptions?: VisualDescription[] };
      const saveDiagnostic = async (diagnostic: object) => {
        await db.$transaction(async tx => {
          const job = await tx.smartImportJob.findFirst({ where: { id: ids[0], state: 'PROCESSING', attempts: attempt } });
          if (!job) throw Error('import lease lost');
          const result = job.result as any ?? {};
          const diagnostics = Array.isArray(result.analysisDiagnostics) ? result.analysisDiagnostics : [];
          await tx.smartImportJob.updateMany({ where: { id: ids[0], state: 'PROCESSING', attempts: attempt },
            data: { result: { ...result, analysisDiagnostics: [...diagnostics, diagnostic].slice(-300) } } });
        });
      };
      const saveFingerprint: NonNullable<Parameters<SmartImportAnalyzer['analyze']>[6]> = async fingerprint => {
        await db.$transaction(async tx => {
          const job = await tx.smartImportJob.findFirst({ where: { id: ids[0], state: 'PROCESSING', attempts: attempt } });
          if (!job) throw Error('import lease lost');
          const result = job.result as any ?? {};
          const fingerprints = Array.isArray(result.requestFingerprints) ? result.requestFingerprints : [];
          const updated = await tx.smartImportJob.updateMany({ where: { id: ids[0], state: 'PROCESSING', attempts: attempt },
            data: { result: { ...result, requestFingerprints: [...fingerprints, { ...fingerprint, batch: offset, attempt }].slice(-300) } } });
          if (!updated.count) throw Error('import lease lost');
        });
      };
      try {
        response = await analyzer(frames.slice(start, start+12), batchText,
          frameIds.slice(start, start+12), hasVideo, !fullScope, broadChannelRights, saveFingerprint);
      } catch (error) {
        if (!(error instanceof SmartImportAnalysisError)) throw error;
        if (error.costUsd !== undefined) {
          const withinLimit = await db.$transaction(tx => settleImportCall(tx, reservation, error.costUsd!));
          if (!withinLimit) return finish('REVIEW','analysis-cost-exceeded', ids[0]);
        }
        await saveDiagnostic(smartImportValidationDiagnostic(error.code, offset));
        // Unknown costs keep the reservation. Neither outcome triggers another AI call.
        return finish('REVIEW', error.code, error.costUsd !== undefined ? ids[0] : undefined);
      }
      const { analysis: part, costUsd } = response;
      const branch = smartImportAnalysisBranch(part, fullScope);
      const withinLimit = await db.$transaction(tx => settleImportCall(tx, reservation, costUsd));
      if (!withinLimit) throw Error('import AI cost exceeded reservation');
      await saveDiagnostic(smartImportDecisionDiagnostic(part, branch, offset));
      // A single unsafe or uncertain batch prevents publication of the entire original.
      if (branch === 'semantic-block' || branch === 'semantic-skip') return finish('SKIPPED', branch);
      if (branch !== 'batch-accepted') return finish('REVIEW', branch);
      if (combined) {
        if (part.cleanedText || part.englishText) return finish('REVIEW','unexpected-caption');
        combined = { ...combined, scopeAssessment: combined.scopeAssessment === 'ORDINARY' ? part.scopeAssessment : combined.scopeAssessment,
          confidence: Math.min(combined.confidence, part.confidence),
          acceptedMediaIds: [...combined.acceptedMediaIds, ...part.acceptedMediaIds] };
      } else combined = part;
      descriptions.push(...parseVisualDescriptions(response.descriptions, frameIds.slice(start, start+12)));
      offset++;
      // Clear the in-flight marker only after a validated response is durably checkpointed.
      const currentResult = await db.smartImportJob.findUniqueOrThrow({ where: { id: ids[0] }, select: { result: true } });
      const saved = await db.smartImportJob.updateMany({ where: { id: ids[0], state: 'PROCESSING', attempts: attempt, leaseUntil: { gt: new Date() } },
        data: { usage: { ledger: true, attempted: false }, result: { ...(currentResult.result as object ?? {}),
          analysisCheckpoint: { planHash, offset, analysis: combined, descriptions } } } });
      if (!saved.count) throw Error('import lease lost');
    }
    if (offset < total) return pause('analysis-checkpoint', 1000);
    if (!combined) throw Error('missing analysis');
    const analysis = combined;
    if (analysis.decision === 'SKIP' || analysis.decision === 'BLOCK' || analysis.safetyFlags.includes('PRIVATE_DATA') || analysis.safetyFlags.includes('SAFETY_VIOLATION')) return finish('SKIPPED', 'semantic-' + analysis.decision.toLowerCase());
    // Uncertain but eligible submissions may enter the private human-review queue.
    // They never inherit a model safety classification or publish automatically.
    if (analysis.decision === 'IMPORT' && (analysis.safetyAssessment !== 'SAFE' || analysis.safetyFlags.length))
      return finish('REVIEW','ordinary-analysis-not-safe');
    const reviewText = sourceForAnalysis;
    if (analysis.decision === 'REVIEW') {
      analysis.cleanedText = reviewText;
      analysis.englishText = '';
    }
    // Drop an entire original if any of its sampled frames was rejected.
    // Accepted album items keep their original ordering and a single caption.
    const accepted = new Set(analysis.acceptedMediaIds);
    const selected = analysis.decision === 'IMPORT'
      ? media.filter(item => frameIds.filter(id => id.startsWith(item.message.message_id + ':')).every(id => accepted.has(id)))
      : media;
    if (selected.length !== media.length) return finish('REVIEW','partial-media');
    // Require a SAFE result for every decoded frame, plus scoped authorization.
    const autoEnabled = automaticImportEnabled() && !channel.importRequiresReview;
    const safetyPolicyApproved = deepSeekImageSafetyConfigured();
    const publication = automaticPublicationDecision({ enabled: autoEnabled, analysis, authorized: channelAuthorized, participantConsentConfirmed: fullScope,
      safetyPolicyApproved, hasVideo, fullVideoSafetyVerified: hasVideo && frameIds.length > 0 && analysis.acceptedMediaIds.length === frameIds.length, allMediaAccepted: selected.length === media.length });
    if (publication === 'BLOCK') return finish('SKIPPED','independent-safety-blocked');
    if (publication !== 'PUBLISH') return finish('REVIEW','ordinary-publication-unavailable');
    const assets: { key: string; mime: string; size: number; metadata: object }[] = [];
    const previousKeys: string[] = Array.isArray((pending[0].result as any)?.stagedKeys) ? (pending[0].result as any).stagedKeys : [];
    for (const item of selected) {
      const key = 'telegram/smart/' + randomUUID() + (item.mime === 'video/mp4' ? '/video' : '/image');
      uploaded.push(key);
      // Journal the key before upload, including ambiguous storage failures.
      const journalState = await db.smartImportJob.findUniqueOrThrow({ where: { id: ids[0] }, select: { result: true } });
      const journal = await db.smartImportJob.updateMany({ where: { id: ids[0], state: 'PROCESSING', attempts: attempt, leaseUntil: { gt: new Date() } },
        data: { result: { ...(journalState.result as object ?? {}), stagedKeys: [...previousKeys, ...uploaded] } } });
      if (!journal.count) throw Error('import lease lost');
      await storage.putBytes(key, item.mime, item.bytes);
      assets.push({ key, mime: item.mime, size: item.bytes.length, metadata: item.mime === 'image/jpeg' ? await inspectImage(item.bytes) : {} });
    }
    const postId = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "TelegramChannel" WHERE "id" = ${channel.id} FOR UPDATE`;
      // Fence every job row against lease expiry and a replacement worker.
      for (const id of [...ids].sort()) await tx.$queryRaw`SELECT "id" FROM "SmartImportJob" WHERE "id" = ${id} FOR UPDATE`;
      const current = await tx.telegramChannel.findUnique({ where: { id: channel.id } });
      const held = await tx.smartImportJob.count({ where: { id: { in: ids }, state: 'PROCESSING', archivedAt: null, attempts: attempt, leaseUntil: { gt: new Date() } } });
      const newer = await tx.smartImportJob.findFirst({ where: { channelId: channel.id, chatId: initial.chatId,
        ...(initial.groupId ? { groupId: initial.groupId } : { messageId: initial.messageId }),
        createdAt: { gt: new Date(Math.max(...members.map(m => m.createdAt.getTime()))) }, id: { notIn: members.map(m => m.id) } } });
      if (!current || current.creatorId !== channel.creatorId || current.telegramChatId !== initial.chatId || current.connectedAt?.getTime() !== channel.connectedAt?.getTime()
        || messages.some(m => !eligibleMessage(m, current)) || held !== ids.length || newer) return null;
      // Recheck ownership and age after external work and before publication.
      const checkTime = new Date();
      const currentEvidence = await smartImportAuthorEvidence(tx, current.creatorId);
      const publish = publication === 'PUBLISH' && automaticImportEnabled() && !current.importRequiresReview
        && await channelHasImportConsent(tx, current, extended || broadChannelRights, fullScope) && currentEvidence.adult
        && currentEvidence.ageEvidence === authorEvidence.ageEvidence && deepSeekImageSafetyConfigured();
      if (!publish) return null;
      const first = messages[0];
      const existing = await tx.post.findFirst({ where: { telegramChannelId: channel.id, telegramSourceChatId: initial.chatId,
        ...(initial.groupId ? { telegramMediaGroupId: initial.groupId } : { telegramMessageId: first.message_id }) }, include: { media: true } });
      if (existing) {
        await lockPost(tx, existing.id);
        if (await ownerRemovedPost(tx, existing.id)) return null;
      }
      const kinds = new Set(selected.map(m => m.mime));
      const data = { creatorId: channel.creatorId, source: 'TELEGRAM_CHANNEL', telegramChannelId: channel.id, telegramPublicationMode: current.publicationMode, telegramSourceChatId: initial.chatId,
        telegramSourceUsername: channel.username, telegramMessageId: first.message_id, telegramMediaGroupId: initial.groupId,
        telegramPublishedAt: first.date ? new Date(first.date*1000) : null, telegramEditedAt: first.edit_date ? new Date(first.edit_date*1000) : null,
        type: kinds.size > 1 ? 'MIXED' : selected[0].mime === 'video/mp4' ? 'VIDEO' : 'IMAGE', isReel: selected.length === 1 && selected[0].mime === 'video/mp4',
        caption: analysis.cleanedText, sanitizedText: analysis.cleanedText, sourceText: source,
        sourceLanguage: analysis.sourceLanguage, status: publish ? 'PUBLISHED' : 'PENDING_MODERATION', ingestStatus: publish ? 'PUBLISHED' : 'PENDING_MODERATION',
        safetyClassification: publish ? 'SAFE' : 'UNCERTAIN',
        safetyReason: analysis.decision === 'REVIEW' ? 'smart-import-review' : 'smart-import-v1',
        moderationEvidence: publish ? { action: 'AUTO_APPROVE', policy: contentPolicyV3.version, safetyPolicy: 'deepseek-policy-v1',
          revision: members.map(j => j.version), at: checkTime.toISOString() } : {}, publishedAt: publish ? checkTime : null };
      const post = existing ? await tx.post.update({ where: { id: existing.id }, data }) : await tx.post.create({ data });
      await tx.postMedia.deleteMany({ where: { postId: post.id } });
      for (const [sortOrder, asset] of assets.entries()) {
        const a = await tx.mediaAsset.create({ data: { creatorId: channel.creatorId, kind: asset.mime === 'video/mp4' ? 'VIDEO' : 'IMAGE',
          storageProvider: process.env.MEDIA_STORAGE_PROVIDER ?? 'local', storageKey: asset.key, mimeType: asset.mime, fileSize: asset.size,
          status: 'READY', ...asset.metadata } });
        await tx.postMedia.create({ data: { postId: post.id, mediaAssetId: a.id, sortOrder } });
        // Descriptions are optional. Missing frames never change the moderation decision.
        const frameSet = new Set(frameIds.filter(id => id.startsWith(selected[sortOrder].message.message_id + ':')));
        const scenes = descriptions.filter(d => frameSet.has(d.mediaId));
        const description = [...new Set(scenes.map(d => d.description))].join(' ').slice(0, 1200);
        const keywords = [...new Set([...scenes.flatMap(d => d.keywords), ...awarenessTerms(description + ' ' + scenes.flatMap(d => d.keywords).join(' '))])].slice(0, 80);
        if (description && keywords.length) await tx.contentAwareness.create({ data: {
          postId: post.id, mediaAssetId: a.id, creatorId: channel.creatorId, description, keywords,
          sourceVersion: awarenessSourceVersion(a.id, asset.key), analyzerVersion: AWARENESS_VERSION
        } });
      }
      await tx.postTranslation.deleteMany({ where: { postId: post.id } });
      if (analysis.englishText) await tx.postTranslation.create({ data: { postId: post.id, language: 'en', text: analysis.englishText,
        provider: 'openrouter', sourceHash: createHash('sha256').update(source).digest('hex') } });
      if (publish) await tx.moderationAction.create({ data: { adminUserId: 'system:smart-import', targetType: 'POST', targetId: post.id, action: 'AUTO_APPROVE', reason: 'scoped-authorization-and-deepseek-safety' } });
      for (const job of pending) await tx.smartImportJob.updateMany({ where: { id: job.id, state: 'PROCESSING', attempts: attempt },
        data: { state: 'DONE', reason: publish ? 'published' : 'pending-moderation', payload: initial.groupId ? job.payload as object : {}, leaseUntil: null,
          result: { ...(job.result as object ?? {}), analysisCheckpoint: null, stagedKeys: job.id === ids[0] ? previousKeys : [], postId: post.id,
            ...(job.id === ids[0] ? { obsoleteAssetIds: existing?.media.map(m => m.mediaAssetId) ?? [] } : {}) } } });
      await tx.telegramChannel.update({ where: { id: channel.id }, data: { lastSuccessfulIngestAt: new Date(), lastError: null } });
      return post.id;
    });
    if (!postId) { for (const key of uploaded) await storage.delete(key).catch(() => undefined); return finish('SKIPPED','stale'); }
    return { status: 'DONE', postId };
  } catch (error) {
    if (error instanceof UnsupportedVideoError) return finish('REVIEW','video-duration-limit');
    // A transaction or upload may have committed despite a lost acknowledgement.
    // The durable journal is reconciled after the lease, with reference checks.
    const attempted = await db.smartImportJob.findFirst({ where: { id: { in: ids }, usage: { path: ['attempted'], equals: true } } }).catch(() => undefined);
    const terminal = !!attempted || attempted === undefined || attempt >= 4;
    await db.smartImportJob.updateMany({ where: { id: { in: ids }, state: 'PROCESSING', attempts: attempt },
      data: { state: terminal ? 'REVIEW' : 'RETRY', reason: 'processing-unavailable', leaseUntil: null,
        nextAttemptAt: new Date(Date.now()+60000) } });
    return { status: terminal ? 'REVIEW' : 'RETRY' };
  }
}
