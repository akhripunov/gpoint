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
  && (url.pathname.endsWith('_test') || (process.env.CI === 'true' && url.pathname === '/gpoint'));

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
      sourceLanguage: 'en', cleanedText: source, englishText: source, safetyFlags: [] } };
  } };
  try {
    await db.userRole.create({ data: { userId: user.id, role: 'ADMIN' } });
    await db.gpointAgeAssurance.create({ data: { userId: user.id, sourceTenantId: 'fixture', ageBand: 'adult',
      status: 'verified', method: 'fixture', version: 1, verifiedAt: new Date() } });
    process.env.GPOINT_IMPORT_PILOT_CREATOR_IDS = creator.id;
    assert.equal((await enqueueSmartImport(db, message)).status, 'QUEUED');
    assert.equal((await enqueueSmartImport(db, message)).status, 'DUPLICATE');
    const job = await db.smartImportJob.findFirstOrThrow({ where: { channelId: channel.id } });
    assert.equal((await processSmartImport(job.id, deps)).status, 'REVIEW');
    assert.equal(calls, 0);
    const preflight = new SmartImportController();
    await assert.rejects(preflight.preflight(headers, job.id, 'APPROVE', { reason: 'checked' }));
    await preflight.preflight(headers, job.id, 'APPROVE', { reason: 'fixture reviewed',
      evidence: { rights: true, consent: true, age: true, privacy: true, fullMediaReviewed: true } });
    const processed = await processSmartImport(job.id, deps);
    assert.equal(processed.status, 'DONE');
    assert.equal(calls, 1);
    const post = await db.post.findFirstOrThrow({ where: { telegramChannelId: channel.id } });
    assert.equal(post.status, 'PENDING_MODERATION');
    assert.equal(post.publishedAt, null);
    const admin = new AdminPlatformController();
    await assert.rejects(admin.moderatePost(headers, post.id, 'APPROVE', { reason: 'checked' }));
    await admin.moderatePost(headers, post.id, 'APPROVE', { reason: 'fixture reviewed',
      evidence: { rights: true, consent: true, age: true, fullMediaReviewed: true, safety: true, contentEligible: true } });
    assert.equal((await db.post.findUniqueOrThrow({ where: { id: post.id } })).status, 'PUBLISHED');
    assert.equal((await processSmartImport(job.id, deps)).status, 'IGNORED');
    assert.equal(calls, 1);
  } finally {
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
