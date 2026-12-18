import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import sharp from 'sharp';

// Never run a mutating integration test against a remote or production database.
const url = (() => { try { return new URL(process.env.DATABASE_URL ?? ''); } catch { return null; } })();
const permitted = process.env.NODE_ENV === 'test' && !!url && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  && (url.pathname.endsWith('_test') || (process.env.CI === 'true' && url.hostname === '127.0.0.1'
    && url.pathname === '/gpoint' && url.username === 'gpoint' && url.password === 'gpoint_dev_only'));

test('smart import preflight, private staging and explicit moderation', { skip: !permitted }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'gpoint-smart-test-'));
  Object.assign(process.env, { GPOINT_SMART_IMPORT_ENABLED: 'true', GPOINT_IMPORT_MAX_CALL_USD: '0.01',
    GPOINT_IMPORT_DAILY_BUDGET_USD: '1', MEDIA_STORAGE_PROVIDER: 'local', GPOINT_MEDIA_ROOT: root });
  const db = new PrismaClient();
  const stamp = randomUUID();
  const user = await db.user.create({ data: { telegramUserId: BigInt('8' + Date.now() + '01') } });
  const creator = await db.creator.create({ data: { displayName: 'Fixture', slug: 'fixture-' + stamp,
    profile: { create: { status: 'APPROVED' } }, owners: { create: { userId: user.id } } } });
  const channel = await db.telegramChannel.create({ data: { creatorId: creator.id, telegramChatId: '-' + stamp,
    status: 'CONNECTED', importMode: 'AUTO', connectedAt: new Date() } });
  const { enqueueSmartImport } = await import('../src/smart-import-queue.js');
  const { processSmartImport } = await import('../src/smart-import-processor.js');
  const { SmartImportController } = await import('../src/smart-import-controller.js');
  const { AdminPlatformController } = await import('../src/creator-platform.js');
  const { createSession } = await import('../src/session.js');
  const message = { chat: { id: channel.telegramChatId }, message_id: 1, caption: 'Hello', photo: [{ file_id: 'fixture' }] };
  const headers = { authorization: 'Bearer ' + createSession(user.id) };
  let calls = 0;
  const image = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#555555' } }).jpeg().toBuffer();
  const deps = { download: async () => image, analyze: async (_images: readonly Buffer[], source: string, ids: string[]) => {
    calls++;
    return { costUsd: 0.001, analysis: { decision: 'IMPORT' as const, mediaCategory: 'PERSON_PHOTO' as const,
      acceptedMediaIds: ids, rejectedMediaIds: [], reasonCode: 'CREATOR_PHOTO', confidence: 0.99,
      sourceLanguage: 'en', cleanedText: source, englishText: source, safetyFlags: [], safetyAssessment: 'SAFE' as const } };
  } };
  try {
    await db.userRole.create({ data: { userId: user.id, role: 'ADMIN' } });
    await db.gpointAgeAssurance.create({ data: { userId: user.id, sourceTenantId: 'fixture', ageBand: 'adult',
      status: 'verified', method: 'fixture', version: 1, verifiedAt: new Date() } });
    process.env.GPOINT_IMPORT_PILOT_CREATOR_IDS = creator.id;
    process.env.GPOINT_IMPORT_PILOT_CHAT_IDS = channel.telegramChatId;
    assert.equal((await enqueueSmartImport(db, message)).status, 'QUEUED');
    assert.equal((await enqueueSmartImport(db, message)).status, 'DUPLICATE');
    const job = await db.smartImportJob.findFirstOrThrow({ where: { channelId: channel.id } });
    assert.equal((await processSmartImport(job.id, deps)).status, 'REVIEW');
    assert.equal(calls, 0);
    const preflight = new SmartImportController();
    await assert.rejects(preflight.preflight(headers, job.id, 'APPROVE', { reason: 'checked' }));
    await preflight.preflight(headers, job.id, 'APPROVE', { reason: 'fixture reviewed',
      evidence: { rights: true, consent: true, age: true, privacy: true, fullMediaReviewed: true, aiProcessing: true } });
    const processed = await processSmartImport(job.id, deps);
    assert.equal(processed.status, 'DONE');
    assert.equal(calls, 1);
    const post = await db.post.findFirstOrThrow({ where: { telegramChannelId: channel.id } });
    assert.equal(post.status, 'PENDING_MODERATION');
    assert.equal(post.publishedAt, null);
    const admin = new AdminPlatformController();
    await assert.rejects(admin.moderatePost(headers, post.id, 'APPROVE', { reason: 'checked' }));
    const revision = (await admin.posts(headers)).find(p => p.id === post.id)?.reviewRevision;
    await assert.rejects(admin.moderatePost(headers, post.id, 'APPROVE', { reason: 'stale', reviewRevision: 'stale', evidence: { rights: true, consent: true, age: true, fullMediaReviewed: true, safety: true, contentEligible: true } }));
    await admin.moderatePost(headers, post.id, 'APPROVE', { reason: 'fixture reviewed', reviewRevision: revision,
      evidence: { rights: true, consent: true, age: true, fullMediaReviewed: true, safety: true, contentEligible: true } });
    assert.equal((await db.post.findUniqueOrThrow({ where: { id: post.id } })).status, 'PUBLISHED');
    assert.equal((await processSmartImport(job.id, deps)).status, 'IGNORED');
    assert.equal(calls, 1);
    const { CreatorPlatformController } = await import('../src/creator-platform.js');
    const creatorApi = new CreatorPlatformController();
    const media = await db.postMedia.findFirstOrThrow({ where: { postId: post.id } });
    await assert.rejects(creatorApi.createPost(headers, { type: 'IMAGE', mediaIds: [media.mediaAssetId] }));
    await assert.rejects(creatorApi.profile(headers, { avatarMediaId: media.mediaAssetId }));
    await assert.rejects(creatorApi.deleteMedia(headers, media.mediaAssetId));
    const oldRevision = (await admin.posts(headers)).find(p => p.id === post.id)?.reviewRevision;
    await enqueueSmartImport(db, { ...message, caption: 'Edited', edit_date: 123 }, true);
    assert.equal((await db.post.findUniqueOrThrow({ where: { id: post.id } })).status, 'HIDDEN');
    await assert.rejects(admin.moderatePost(headers, post.id, 'APPROVE', { reason: 'stale',
      reviewRevision: oldRevision, evidence: { rights: true, consent: true, age: true, fullMediaReviewed: true, safety: true, contentEligible: true } }));
    const edited = await db.smartImportJob.findFirstOrThrow({ where: { channelId: channel.id, state: 'QUEUED' } });
    assert.equal((await processSmartImport(edited.id, deps)).status, 'REVIEW');
    await preflight.preflight(headers, edited.id, 'APPROVE', { reason: 'fixture reviewed',
      evidence: { rights: true, consent: true, age: true, privacy: true, fullMediaReviewed: true, aiProcessing: true } });
    const concurrent = await Promise.all([processSmartImport(edited.id, deps), processSmartImport(edited.id, deps)]);
    assert.equal(concurrent.filter(x => x.status === 'DONE').length, 1);
    assert.equal(calls, 2);
    assert.equal((await db.post.findUniqueOrThrow({ where: { id: post.id } })).status, 'PENDING_MODERATION');
    await assert.rejects(admin.moderatePost(headers, post.id, 'APPROVE', { reason: 'old approval',
      reviewRevision: oldRevision, evidence: { rights: true, consent: true, age: true, fullMediaReviewed: true, safety: true, contentEligible: true } }));
    const album1 = { ...message, message_id: 10, media_group_id: 'album' };
    const album2 = { ...message, message_id: 11, media_group_id: 'album', caption: '' };
    await enqueueSmartImport(db, album1);
    const a1 = await db.smartImportJob.findFirstOrThrow({ where: { channelId: channel.id, messageId: 10 } });
    await db.smartImportJob.update({ where: { id: a1.id }, data: { nextAttemptAt: new Date(0) } });
    assert.equal((await processSmartImport(a1.id, deps)).status, 'REVIEW');
    await preflight.preflight(headers, a1.id, 'APPROVE', { reason: 'album reviewed',
      evidence: { rights: true, consent: true, age: true, privacy: true, fullMediaReviewed: true, aiProcessing: true } });
    await db.smartImportJob.update({ where: { id: a1.id }, data: { nextAttemptAt: new Date(0) } });
    assert.equal((await processSmartImport(a1.id, deps)).status, 'DONE');
    await enqueueSmartImport(db, album2);
    const a2 = await db.smartImportJob.findFirstOrThrow({ where: { channelId: channel.id, messageId: 11 } });
    await db.smartImportJob.update({ where: { id: a2.id }, data: { nextAttemptAt: new Date(0) } });
    assert.equal((await processSmartImport(a2.id, deps)).status, 'REVIEW');
    await preflight.preflight(headers, a2.id, 'APPROVE', { reason: 'late part reviewed',
      evidence: { rights: true, consent: true, age: true, privacy: true, fullMediaReviewed: true, aiProcessing: true } });
    await db.smartImportJob.update({ where: { id: a2.id }, data: { nextAttemptAt: new Date(0) } });
    assert.equal((await processSmartImport(a2.id, deps)).status, 'DONE');
    const albumPost = await db.post.findFirstOrThrow({ where: { telegramChannelId: channel.id, telegramMediaGroupId: 'album' }, include: { media: true } });
    assert.equal(albumPost.media.length, 2);
    assert.equal(albumPost.status, 'PENDING_MODERATION');
    assert.equal(calls, 4);
    assert.equal((await enqueueSmartImport(db, album1)).status, 'DUPLICATE');
    assert.equal((await enqueueSmartImport(db, { ...message, caption: 'old', edit_date: 100 }, true)).status, 'STALE');
    await db.telegramChannel.update({ where: { id: channel.id }, data: { status: 'DISCONNECTED' } });
    await db.telegramChannel.update({ where: { id: channel.id }, data: { status: 'CONNECTED', connectedAt: new Date(Date.now()+10000) } });
    const disconnected = await enqueueSmartImport(db, { ...message, message_id: 20 });
    assert.equal(disconnected.status, 'QUEUED');
    const fresh = await db.smartImportJob.findFirstOrThrow({ where: { channelId: channel.id, messageId: 20 } });
    assert.equal((await processSmartImport(fresh.id, deps)).status, 'REVIEW');
    await preflight.preflight(headers, fresh.id, 'APPROVE', { reason: 'checked',
      evidence: { rights: true, consent: true, age: true, privacy: true, fullMediaReviewed: true, aiProcessing: true } });
    await db.telegramChannel.update({ where: { id: channel.id }, data: { status: 'DISCONNECTED' } });
    assert.equal((await processSmartImport(fresh.id, deps)).status, 'SKIPPED');
    assert.equal(calls, 4);
    await db.telegramChannel.update({ where: { id: channel.id }, data: { status: 'CONNECTED', connectedAt: new Date(Date.now()+20000) } });
    const beforeReconnect = await enqueueSmartImport(db, { ...message, message_id: 21 });
    assert.equal(beforeReconnect.status, 'QUEUED');
    const oldConnection = await db.smartImportJob.findFirstOrThrow({ where: { channelId: channel.id, messageId: 21 } });
    await db.telegramChannel.update({ where: { id: channel.id }, data: { connectedAt: new Date(Date.now()+30000) } });
    assert.equal((await processSmartImport(oldConnection.id, deps)).status, 'SKIPPED');
    const { reconcileStagedMedia } = await import('../src/smart-import-bull.js');
    const { mediaStorageFromEnv } = await import('../src/media-storage.js');
    const journal = await db.smartImportJob.findFirstOrThrow({ where: { channelId: channel.id,
      result: { path: ['obsoleteAssetIds'], array_contains: [media.mediaAssetId] } } });
    const shared = await db.post.create({ data: { creatorId: creator.id, type: 'IMAGE', status: 'DRAFT',
      media: { create: { mediaAssetId: media.mediaAssetId, sortOrder: 0 } } } });
    await db.smartImportJob.update({ where: { id: journal.id }, data: { updatedAt: new Date(0) } });
    await reconcileStagedMedia(db);
    const retained = await db.mediaAsset.findUniqueOrThrow({ where: { id: media.mediaAssetId } });
    assert.ok((await mediaStorageFromEnv().readBytes(retained.storageKey)).length);
    await db.postMedia.deleteMany({ where: { postId: shared.id } });
    await db.post.delete({ where: { id: shared.id } });
    await db.smartImportJob.update({ where: { id: journal.id }, data: { updatedAt: new Date(0) } });
    await reconcileStagedMedia(db);
    assert.equal(await db.mediaAsset.findUnique({ where: { id: media.mediaAssetId } }), null);
    await assert.rejects(mediaStorageFromEnv().readBytes(retained.storageKey));
    const approveFixture = async (messageId: number) => {
      await enqueueSmartImport(db, { ...message, message_id: messageId });
      const item = await db.smartImportJob.findFirstOrThrow({ where: { channelId: channel.id, messageId } });
      assert.equal((await processSmartImport(item.id, deps)).status, 'REVIEW');
      await preflight.preflight(headers, item.id, 'APPROVE', { reason: 'checked',
        evidence: { rights: true, consent: true, age: true, privacy: true, fullMediaReviewed: true, aiProcessing: true } });
      return item.id;
    };
    const failed = await approveFixture(30);
    let failedCalls = 0;
    const failedDeps = { ...deps, analyze: async () => { failedCalls++; throw Error('unknown provider outcome'); } };
    assert.equal((await processSmartImport(failed, failedDeps)).status, 'REVIEW');
    assert.equal((await processSmartImport(failed, failedDeps)).status, 'IGNORED');
    assert.equal(failedCalls, 1);
    assert.equal((await db.smartImportJob.findUniqueOrThrow({ where: { id: failed } })).usage?.['reserved' as never], 0.01);
    const fenced = await approveFixture(31);
    const fenceDeps = { ...deps, analyze: async (...args: Parameters<typeof deps.analyze>) => {
      const response = await deps.analyze(...args);
      await db.smartImportJob.update({ where: { id: fenced }, data: { leaseUntil: new Date(0), state: 'RETRY' } });
      return response;
    } };
    assert.notEqual((await processSmartImport(fenced, fenceDeps)).status, 'DONE');
    assert.equal(await db.post.count({ where: { telegramChannelId: channel.id, telegramMessageId: 31 } }), 0);
    // Seed existing revision-bound evidence as a fixture. No admin action is
    // performed by the processing path; this does not prove evidence exists in production.
    process.env.GPOINT_SMART_IMPORT_AUTOPUBLISH_ENABLED = 'true';
    process.env.GPOINT_CREATOR_AGREEMENT_URL = 'https://example.test/terms';
    process.env.GPOINT_CREATOR_AGREEMENT_VERSION = 'fixture-v1';
    process.env.GPOINT_IMPORT_IMAGE_SAFETY_POLICY_APPROVED = 'true';
    const liveChannel = await db.telegramChannel.findUniqueOrThrow({ where: { id: channel.id } });
    process.env.GPOINT_IMPORT_CHANNEL_GRANT = JSON.stringify({ creatorId: creator.id, channelId: channel.id,
      telegramChatId: channel.telegramChatId, connectedAt: liveChannel.connectedAt?.toISOString(), agreementVersion: 'fixture-v1',
      agreementUrl: 'https://example.test/terms', evidenceReference: 'fixture-authorized-scope', rights: true,
      aiProcessing: true, participantConsentAndAge: true, privacy: true, coversFuturePosts: true, expiresAt: new Date(Date.now()+3600000).toISOString() });
    await db.creatorAgreementAcceptance.create({ data: { userId: user.id, version: 'fixture-v1', documentUrl: 'https://example.test/terms' } });
    const autoMessage = { ...message, message_id: 40 };
    await enqueueSmartImport(db, autoMessage);
    const autoJob = await db.smartImportJob.findFirstOrThrow({ where: { channelId: channel.id, messageId: 40 } });
    assert.equal((await processSmartImport(autoJob.id, deps)).status, 'DONE');
    assert.equal((await db.post.findFirstOrThrow({ where: { telegramChannelId: channel.id, telegramMessageId: 40 } })).status, 'PUBLISHED');
    for (const [messageId, classification] of [[41, 'BLOCKED'], [42, 'UNCERTAIN']] as const) {
      await enqueueSmartImport(db, { ...message, message_id: messageId });
      const item = await db.smartImportJob.findFirstOrThrow({ where: { channelId: channel.id, messageId } });
      await processSmartImport(item.id, { ...deps, analyze: async (images, source, ids) => {
        const response = await deps.analyze(images, source, ids); return { ...response, analysis: { ...response.analysis, safetyAssessment: classification } };
      } });
      assert.equal(await db.post.count({ where: { telegramChannelId: channel.id, telegramMessageId: messageId, status: 'PUBLISHED' } }), 0);
    }
    // A separate ordinary-only fixture: no verified age, no agreement
    // receipt, and no per-post approval. No real channel or detector is used.
    delete process.env.GPOINT_IMPORT_CHANNEL_GRANT;
    await db.creatorAgreementAcceptance.deleteMany({ where: { userId: user.id } });
    await db.gpointAgeAssurance.updateMany({ where: { userId: user.id }, data: {
      status: 'self_attested', method: 'self_attested', verifiedAt: null, assertedAt: new Date() } });
    process.env.GPOINT_IMPORT_ORDINARY_CHANNEL_GRANT = JSON.stringify({
      scope: 'ordinary-images-only', creatorId: creator.id, channelId: channel.id,
      telegramChatId: channel.telegramChatId, connectedAt: liveChannel.connectedAt?.toISOString(),
      evidenceReference: 'fixture-ordinary-authorized-scope', rights: true, aiProcessing: true,
      participantConsent: true, privacy: true, coversFuturePosts: true,
      expiresAt: new Date(Date.now()+3600000).toISOString()
    });
    Object.assign(process.env, { GPOINT_MISSKEY_ENABLED: 'true', GPOINT_SAFETY_PROVIDER: 'misskey-sensitive-detector',
      GPOINT_SAFETY_URL: 'http://gpoint-sensitive-detector:3009', GPOINT_SAFETY_API_KEY: 'synthetic-only' });
    const ordinary = { ...deps, classifyOrdinary: async () => [{ classification: 'SAFE', confidence: 0.99 }],
      analyze: async (images: readonly Buffer[], source: string, ids: string[], video: boolean, ordinaryOnly?: boolean) => {
        assert.equal(video, false); assert.equal(ordinaryOnly, true);
        return deps.analyze(images, source, ids);
      } };
    await enqueueSmartImport(db, { ...message, message_id: 50 });
    const ordinaryJob = await db.smartImportJob.findFirstOrThrow({ where: { channelId: channel.id, messageId: 50 } });
    assert.equal((await processSmartImport(ordinaryJob.id, ordinary)).status, 'DONE');
    assert.equal((await db.post.findFirstOrThrow({ where: { telegramChannelId: channel.id, telegramMessageId: 50 } })).status, 'PUBLISHED');
    for (const [messageId, classification] of [[51,'SUGGESTIVE'],[52,'EXPLICIT'],[53,'UNCERTAIN']] as const) {
      await enqueueSmartImport(db, { ...message, message_id: messageId });
      const job = await db.smartImportJob.findFirstOrThrow({ where: { channelId: channel.id, messageId } });
      const before: number = calls;
      assert.equal((await processSmartImport(job.id, { ...ordinary, classifyOrdinary: async () => [{ classification, confidence: 0.99 }] })).status, 'REVIEW');
      assert.equal(calls, before);
      assert.equal(await db.post.count({ where: { telegramChannelId: channel.id, telegramMessageId: messageId } }), 0);
    }
    await enqueueSmartImport(db, { ...message, message_id: 54 });
    const uncertain = await db.smartImportJob.findFirstOrThrow({ where: { channelId: channel.id, messageId: 54 } });
    assert.equal((await processSmartImport(uncertain.id, { ...ordinary, analyze: async (images, source, ids) => {
      const result = await deps.analyze(images, source, ids);
      return { ...result, analysis: { ...result.analysis, safetyAssessment: 'UNCERTAIN' as const } };
    } })).status, 'REVIEW');
    assert.equal(await db.post.count({ where: { telegramChannelId: channel.id, telegramMessageId: 54 } }), 0);
  } finally {
    delete process.env.GPOINT_IMPORT_ORDINARY_CHANNEL_GRANT;
    delete process.env.GPOINT_SAFETY_API_KEY;
    await db.creatorAgreementAcceptance.deleteMany({ where: { userId: user.id } });
    await db.moderationAction.deleteMany({ where: { adminUserId: 'system:smart-import', targetId: { in: (await db.post.findMany({ where: { telegramChannelId: channel.id }, select: { id: true } })).map(p => p.id) } } });
    await db.moderationAction.deleteMany({ where: { adminUserId: user.id } });
    await db.smartImportJob.deleteMany({ where: { channelId: channel.id } });
    await db.postMedia.deleteMany({ where: { post: { telegramChannelId: channel.id } } });
    await db.postTranslation.deleteMany({ where: { post: { telegramChannelId: channel.id } } });
    await db.post.deleteMany({ where: { telegramChannelId: channel.id } });
    await db.mediaAsset.deleteMany({ where: { creatorId: creator.id } });
    await db.telegramChannel.delete({ where: { id: channel.id } });
    await db.creatorOwner.deleteMany({ where: { creatorId: creator.id } });
    await db.creatorProfile.deleteMany({ where: { creatorId: creator.id } });
    await db.creator.delete({ where: { id: creator.id } });
    await db.gpointAgeAssurance.deleteMany({ where: { userId: user.id } });
    await db.userRole.deleteMany({ where: { userId: user.id } });
    await db.user.delete({ where: { id: user.id } });
    await db.$disconnect(); await rm(root, { recursive: true, force: true });
  }
});
