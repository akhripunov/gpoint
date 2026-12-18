import { PrismaClient } from '@prisma/client';
import { randomUUID, createHash } from 'node:crypto';
import { SmartImportAnalyzer, smartImportEnabled, smartImportPilotScope } from './smart-import-ai.js';
import { downloadImportMedia, imagePreview, videoFrames, UnsupportedVideoError } from './smart-import-media.js';
import { containsPrivateText, eligibleMessage, preflightApproved, privateAnalysisText } from './smart-import-queue.js';
import { automaticImportEnabled, automaticPublicationDecision } from './smart-import-publication.js';
import { channelImportGrant, ordinaryChannelImportGrant, smartImportAuthorEvidence } from './smart-import-evidence.js';
import { MisskeySensitiveDetectorProvider } from './safety-provider.js';
import { mediaStorageFromEnv } from './media-storage.js';
import { inspectImage } from './media-metadata.js';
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
export function ordinaryLocalDetectorConfigured(env: NodeJS.ProcessEnv = process.env) {
  return env.GPOINT_IMPORT_IMAGE_SAFETY_POLICY_APPROVED === 'true'
    && env.GPOINT_MISSKEY_ENABLED === 'true' && env.GPOINT_SAFETY_PROVIDER === 'misskey-sensitive-detector'
    && env.GPOINT_SAFETY_URL === 'http://gpoint-sensitive-detector:3009'
    && Boolean(env.GPOINT_SAFETY_API_KEY?.trim());
}
export function ordinaryImageBatchSafe(results: readonly { classification: string; confidence?: number }[], count: number) {
  return count > 0 && results.length === count
    && results.every(r => r.classification === 'SAFE' && typeof r.confidence === 'number'
      && Number.isFinite(r.confidence) && r.confidence >= 0.95 && r.confidence <= 1);
}
export async function processSmartImport(id: string, deps: {
  analyze?: SmartImportAnalyzer['analyze']; download?: typeof downloadImportMedia; frames?: typeof videoFrames;
  classifyOrdinary?: (images: readonly Buffer[]) => Promise<readonly { classification: string; confidence?: number }[]>;
} = {}) {
  if (!smartImportEnabled()) return { status: 'DISABLED' };
  const initial = await db.smartImportJob.findUnique({ where: { id } });
  if (!initial || !['QUEUED','RETRY'].includes(initial.state)) return { status: 'IGNORED' };
  const group = await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${initial.channelId + ':' + initial.chatId + ':' + (initial.groupId ?? initial.messageId)}))`;
    const rows = await tx.smartImportJob.findMany({ where: { channelId: initial.channelId, chatId: initial.chatId,
      ...(initial.groupId ? { groupId: initial.groupId } : { messageId: initial.messageId, groupId: null })
    }, orderBy: [{ messageId: 'asc' }, { createdAt: 'desc' }] });
    if (!rows.length) return [];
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
  const finish = async (state: string, reason: string) => {
    await db.smartImportJob.updateMany({ where: { id: { in: ids }, state: 'PROCESSING', attempts: attempt },
      data: { state, reason, leaseUntil: null, ...(!['RETRY','REVIEW'].includes(state) ? { payload: {} } : {}) } });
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
    // Only explicitly authorized creators may be sent to the external provider during the pilot.
    if (!smartImportPilotScope(channel.creatorId, initial.chatId)) return finish('REVIEW','pilot-authorization-required');
    const authorEvidence = await smartImportAuthorEvidence(db, channel.creatorId);
    const channelAuthorized = channelImportGrant(channel, authorEvidence);
    const ordinaryOnly = !channelAuthorized && ordinaryChannelImportGrant(channel);
    if (ordinaryOnly) {
      // No sampled video or intimate content may use the ordinary-only path.
      if (messages.some(m => !!m.video || !m.photo?.length) || !ordinaryLocalDetectorConfigured())
        return finish('REVIEW','ordinary-safety-unavailable');
    } else {
      if (!authorEvidence.adult) return finish('REVIEW','verified-adult-creator-required');
      if (!channelAuthorized && messages.some((m, i) => !preflightApproved(members[i], m))) return finish('REVIEW','local-preflight-required');
    }
    if (members.length > 10) return finish('REVIEW','album-too-large');
    if (!messages.some(m => (m.caption ?? m.text ?? '').trim())) return finish('REVIEW','caption-policy-undecided');
    if (messages.some(m => containsPrivateText(m.caption ?? m.text ?? ''))) return finish('REVIEW','private-data-screen');
    if (process.env.NODE_ENV === 'production' && !privateBunnyStorageConfigured(process.env))
      throw Error('private storage required');
    const media: { message: TelegramChannelPost; bytes: Buffer; mime: string }[] = [];
    const frames: Buffer[] = []; const frameIds: string[] = [];
    for (const m of messages) {
      const bytes = await (deps.download ?? downloadImportMedia)(m);
      const video = Boolean(m.video);
      const samples = video ? await (deps.frames ?? videoFrames)(bytes) : [await imagePreview(bytes)];
      if (!samples.length || frames.length + samples.length > 12) return finish('REVIEW','frame-limit');
      for (const [i, frame] of samples.entries()) { frames.push(frame); frameIds.push(m.message_id + ':' + i); }
      media.push({ message: m, bytes, mime: video ? 'video/mp4' : 'image/jpeg' });
    }
    if (ordinaryOnly) {
      // Inspect every original locally before transmitting anything to the external provider.
      const detector = new MisskeySensitiveDetectorProvider(process.env.GPOINT_SAFETY_URL!, process.env.GPOINT_SAFETY_API_KEY);
      const results = await (deps.classifyOrdinary ?? detector.classifyImages.bind(detector))(media.map(m => m.bytes));
      if (!ordinaryImageBatchSafe(results, media.length)) return finish('REVIEW','ordinary-image-not-safe');
    }
    const captionMessages = messages.filter(m => (m.caption ?? m.text ?? '').trim());
    const source = captionMessages.map(m => m.caption ?? m.text ?? '').join('\n');
    // Album frame IDs are mapped back to their original Telegram message.
    // Reserve before the only paid request. An ambiguous outcome is never retried automatically.
    const max = Number(process.env.GPOINT_IMPORT_MAX_CALL_USD);
    const daily = Number(process.env.GPOINT_IMPORT_DAILY_BUDGET_USD);
    if (!(Number.isFinite(max) && max > 0 && Number.isFinite(daily) && daily >= max)) throw Error('budget unavailable');
    const day = new Date().toISOString().slice(0, 10);
    const reserved = await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(684319215)`;
      await tx.$queryRaw`SELECT "id" FROM "TelegramChannel" WHERE "id" = ${channel.id} FOR UPDATE`;
      const liveChannel = await tx.telegramChannel.findUnique({ where: { id: channel.id } });
      if (!liveChannel || liveChannel.connectedAt?.getTime() !== channel.connectedAt?.getTime()
        || liveChannel.creatorId !== channel.creatorId
        || liveChannel.telegramChatId !== initial.chatId || messages.some(m => !eligibleMessage(m, liveChannel)))
        throw Error('channel changed');
      const liveEvidence = await smartImportAuthorEvidence(tx, liveChannel.creatorId);
      if (ordinaryOnly ? (!ordinaryChannelImportGrant(liveChannel) || !ordinaryLocalDetectorConfigured())
        : (!liveEvidence.adult || (!channelImportGrant(liveChannel, liveEvidence)
        && messages.some((m, i) => !preflightApproved(members[i], m))))) throw Error('authorization changed');
      for (const id of [...ids].sort()) await tx.$queryRaw`SELECT "id" FROM "SmartImportJob" WHERE "id" = ${id} FOR UPDATE`;
      const superseding = await tx.smartImportJob.findFirst({ where: { channelId: channel.id, chatId: initial.chatId,
        ...(initial.groupId ? { groupId: initial.groupId } : { messageId: initial.messageId }),
        createdAt: { gt: new Date(Math.max(...members.map(m => m.createdAt.getTime()))) }, id: { notIn: members.map(m => m.id) } } });
      if (superseding) throw Error('source revision changed');
      const held = await tx.smartImportJob.count({ where: { id: { in: ids }, state: 'PROCESSING', attempts: attempt, leaseUntil: { gt: new Date() } } });
      if (held !== ids.length) throw Error('import lease lost');
      const rows = await tx.smartImportJob.findMany({ where: { usage: { path: ['day'], equals: day } }, select: { usage: true } });
      const spent = rows.reduce((sum, r) => sum + Number((r.usage as any)?.reserved ?? 0), 0);
      if (spent + max > daily) return false;
      await tx.smartImportJob.update({ where: { id: ids[0] }, data: { usage: { day, reserved: max, attempted: true } } });
      return true;
    });
    if (!reserved) {
      await db.smartImportJob.updateMany({ where: { id: { in: ids }, state: 'PROCESSING', attempts: attempt },
        data: { state: 'RETRY', reason: 'budget-paused', leaseUntil: null, nextAttemptAt: new Date(Date.now()+60000) } });
      return { status: 'BUDGET_PAUSED' };
    }
    const sourceForAnalysis = captionMessages.map(privateAnalysisText).filter(Boolean).join('\n');
    const { analysis, costUsd } = await (deps.analyze ?? new SmartImportAnalyzer().analyze.bind(new SmartImportAnalyzer()))(frames, sourceForAnalysis, frameIds, media.some(m => m.mime === 'video/mp4'), ordinaryOnly);
    // Keep the reservation on unknown outcomes. Record actual cost even when the ceiling was exceeded.
    await db.smartImportJob.update({ where: { id: ids[0] }, data: { usage: { day, reserved: costUsd, actual: costUsd, attempted: true } } });
    if (costUsd > max) throw Error('import AI cost exceeded reservation');
    if (analysis.decision === 'SKIP' || analysis.decision === 'BLOCK' || analysis.safetyFlags.includes('PRIVATE_DATA') || analysis.safetyFlags.includes('SAFETY_VIOLATION')) return finish('SKIPPED', 'semantic-' + analysis.decision.toLowerCase());
    // Uncertain but eligible submissions may enter the private human-review queue.
    // They never inherit a model safety classification or publish automatically.
    if (ordinaryOnly && (analysis.decision !== 'IMPORT' || analysis.safetyAssessment !== 'SAFE' || analysis.safetyFlags.length))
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
    if (!selected.length || (ordinaryOnly && selected.length !== media.length)) return finish('REVIEW','partial-media');
    // A thematic result alone never establishes safety. The separately
    // approved image policy must cover the complete image, never sampled video.
    const hasVideo = selected.some(item => item.mime === 'video/mp4');
    const autoEnabled = automaticImportEnabled() && channel.importMode !== 'MANUAL';
    const safetyPolicyApproved = process.env.GPOINT_IMPORT_IMAGE_SAFETY_POLICY_APPROVED === 'true';
    const publication = automaticPublicationDecision({ enabled: autoEnabled, analysis, authorized: channelAuthorized || ordinaryOnly,
      safetyPolicyApproved, hasVideo, allMediaAccepted: selected.length === media.length });
    if (publication === 'BLOCK') return finish('SKIPPED','independent-safety-blocked');
    if (ordinaryOnly && publication !== 'PUBLISH') return finish('REVIEW','ordinary-publication-unavailable');
    const assets: { key: string; mime: string; size: number; metadata: object }[] = [];
    const previousKeys: string[] = Array.isArray((pending[0].result as any)?.stagedKeys) ? (pending[0].result as any).stagedKeys : [];
    for (const item of selected) {
      const key = 'telegram/smart/' + randomUUID() + (item.mime === 'video/mp4' ? '/video' : '/image');
      uploaded.push(key);
      // Journal the key before upload, including ambiguous storage failures.
      const journal = await db.smartImportJob.updateMany({ where: { id: ids[0], state: 'PROCESSING', attempts: attempt, leaseUntil: { gt: new Date() } },
        data: { result: { ...(pending[0].result as object ?? {}), stagedKeys: [...previousKeys, ...uploaded] } } });
      if (!journal.count) throw Error('import lease lost');
      await storage.putBytes(key, item.mime, item.bytes);
      assets.push({ key, mime: item.mime, size: item.bytes.length, metadata: item.mime === 'image/jpeg' ? await inspectImage(item.bytes) : {} });
    }
    const postId = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "TelegramChannel" WHERE "id" = ${channel.id} FOR UPDATE`;
      // Fence every job row against lease expiry and a replacement worker.
      for (const id of [...ids].sort()) await tx.$queryRaw`SELECT "id" FROM "SmartImportJob" WHERE "id" = ${id} FOR UPDATE`;
      const current = await tx.telegramChannel.findUnique({ where: { id: channel.id } });
      const held = await tx.smartImportJob.count({ where: { id: { in: ids }, state: 'PROCESSING', attempts: attempt, leaseUntil: { gt: new Date() } } });
      const newer = await tx.smartImportJob.findFirst({ where: { channelId: channel.id, chatId: initial.chatId,
        ...(initial.groupId ? { groupId: initial.groupId } : { messageId: initial.messageId }),
        createdAt: { gt: new Date(Math.max(...members.map(m => m.createdAt.getTime()))) }, id: { notIn: members.map(m => m.id) } } });
      if (!current || current.creatorId !== channel.creatorId || current.telegramChatId !== initial.chatId || current.connectedAt?.getTime() !== channel.connectedAt?.getTime()
        || messages.some(m => !eligibleMessage(m, current)) || held !== ids.length || newer) return null;
      // Recheck ownership and age after external work and before publication.
      const checkTime = new Date();
      const currentEvidence = await smartImportAuthorEvidence(tx, channel.creatorId, process.env, checkTime);
      const publish = publication === 'PUBLISH' && automaticImportEnabled() && current.importMode !== 'MANUAL'
        && smartImportPilotScope(channel.creatorId, initial.chatId)
        && (ordinaryOnly ? ordinaryChannelImportGrant(current) && ordinaryLocalDetectorConfigured()
          : channelImportGrant(current, currentEvidence));
      if (ordinaryOnly && !publish) return null;
      const first = messages[0];
      const existing = await tx.post.findFirst({ where: { telegramChannelId: channel.id, telegramSourceChatId: initial.chatId,
        ...(initial.groupId ? { telegramMediaGroupId: initial.groupId } : { telegramMessageId: first.message_id }) }, include: { media: true } });
      const kinds = new Set(selected.map(m => m.mime));
      const data = { creatorId: channel.creatorId, source: 'TELEGRAM_CHANNEL', telegramChannelId: channel.id, telegramSourceChatId: initial.chatId,
        telegramSourceUsername: channel.username, telegramMessageId: first.message_id, telegramMediaGroupId: initial.groupId,
        telegramPublishedAt: first.date ? new Date(first.date*1000) : null, telegramEditedAt: first.edit_date ? new Date(first.edit_date*1000) : null,
        type: kinds.size > 1 ? 'MIXED' : selected[0].mime === 'video/mp4' ? 'VIDEO' : 'IMAGE', isReel: selected.length === 1 && selected[0].mime === 'video/mp4',
        caption: analysis.cleanedText, sanitizedText: analysis.cleanedText, sourceText: source,
        sourceLanguage: analysis.sourceLanguage, status: publish ? 'PUBLISHED' : 'PENDING_MODERATION', ingestStatus: publish ? 'PUBLISHED' : 'PENDING_MODERATION',
        safetyClassification: publish ? 'SAFE' : 'UNCERTAIN',
        safetyReason: analysis.decision === 'REVIEW' ? 'smart-import-review' : 'smart-import-v1',
        moderationEvidence: publish ? { action: 'AUTO_APPROVE', policy: 'gpoint-content-policy-v1', safetyPolicy: ordinaryOnly ? 'ordinary-image-local-and-ai' : 'approved-image-policy',
          revision: members.map(j => j.version), at: checkTime.toISOString() } : {}, publishedAt: publish ? checkTime : null };
      const post = existing ? await tx.post.update({ where: { id: existing.id }, data }) : await tx.post.create({ data });
      await tx.postMedia.deleteMany({ where: { postId: post.id } });
      for (const [sortOrder, asset] of assets.entries()) {
        const a = await tx.mediaAsset.create({ data: { creatorId: channel.creatorId, kind: asset.mime === 'video/mp4' ? 'VIDEO' : 'IMAGE',
          storageProvider: process.env.MEDIA_STORAGE_PROVIDER ?? 'local', storageKey: asset.key, mimeType: asset.mime, fileSize: asset.size,
          status: 'READY', ...asset.metadata } });
        await tx.postMedia.create({ data: { postId: post.id, mediaAssetId: a.id, sortOrder } });
      }
      await tx.postTranslation.deleteMany({ where: { postId: post.id } });
      if (analysis.englishText) await tx.postTranslation.create({ data: { postId: post.id, language: 'en', text: analysis.englishText,
        provider: 'openrouter', sourceHash: createHash('sha256').update(source).digest('hex') } });
      if (publish) await tx.moderationAction.create({ data: { adminUserId: 'system:smart-import', targetType: 'POST', targetId: post.id, action: 'AUTO_APPROVE', reason: ordinaryOnly ? 'ordinary-scoped-authorization-and-image-policy' : 'scoped-authorization-and-image-policy' } });
      for (const job of pending) await tx.smartImportJob.updateMany({ where: { id: job.id, state: 'PROCESSING', attempts: attempt },
        data: { state: 'DONE', reason: publish ? 'published' : 'pending-moderation', payload: initial.groupId ? job.payload as object : {}, leaseUntil: null,
          result: { ...(job.result as object ?? {}), stagedKeys: job.id === ids[0] ? previousKeys : [], postId: post.id,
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
