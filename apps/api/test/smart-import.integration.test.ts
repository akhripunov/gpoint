import { writeChannelRights, writeConsent } from '../src/smart-import-consent.js';
import { webVisiblePost, telegramMediaPost } from '../src/telegram-publication-visibility.js';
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

test('global smart import authorizes independent channels and fails closed', { skip: !permitted }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'gpoint-global-test-'));
  Object.assign(process.env, { GPOINT_SMART_IMPORT_ENABLED: 'true', GPOINT_SMART_IMPORT_AUTOPUBLISH_ENABLED: 'true', GPOINT_IMPORT_SCOPE: 'consented-channels-v1',
    GPOINT_IMPORT_MAX_CALL_USD: '0.01', GPOINT_IMPORT_DAILY_BUDGET_USD: '1', MEDIA_STORAGE_PROVIDER: 'local',
    GPOINT_MEDIA_ROOT: root, GPOINT_IMPORT_IMAGE_SAFETY_POLICY_APPROVED: 'true', GPOINT_IMPORT_SAFETY_MODE: 'deepseek-policy-v1', GPOINT_IMPORT_STRICT_ZDR_CONFIRMED: 'true' });
  const db = new PrismaClient();
  const { enqueueSmartImport } = await import('../src/smart-import-queue.js');
  const { processSmartImport } = await import('../src/smart-import-processor.js');
  const { SmartImportAnalyzer } = await import('../src/smart-import-ai.js');
  const fixtures: { user: string; creator: string; channel: string }[] = [];
  const image = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#555555' } }).jpeg().toBuffer();
  let calls = 0;
  const deps = { download: async () => image,
    analyze: async (_images: readonly Buffer[], source: string, ids: string[]) => { calls++; return { costUsd: .001,
      analysis: { decision: 'IMPORT' as const, mediaCategory: 'PERSON_PHOTO' as const, acceptedMediaIds: ids,
        rejectedMediaIds: [], reasonCode: 'ORDINARY_CONTENT', scopeAssessment: 'ORDINARY' as const, confidence: .99, sourceLanguage: 'en', cleanedText: source,
        englishText: source, safetyFlags: [], safetyAssessment: 'SAFE' as const } }; } };
  try {
    for (let i=0;i<2;i++) {
      const stamp = randomUUID();
      const user = await db.user.create({ data: { telegramUserId: BigInt(String(Date.now()) + String(i) + '01') } });
      const creator = await db.creator.create({ data: { displayName: 'Fixture', slug: 'fixture-' + stamp,
        profile: { create: { status: 'APPROVED' } }, owners: { create: { userId: user.id } } } });
      const channel = await db.telegramChannel.create({ data: { creatorId: creator.id, telegramChatId: '-' + stamp,
        status: 'CONNECTED', connectedAt: new Date(), publicationMode: i ? 'MINI_APP_ONLY' : 'MINI_APP_AND_WEB' } });
      fixtures.push({ user: user.id, creator: creator.id, channel: channel.id });
      await writeChannelRights(db, user.id, channel, new Date());
      await db.gpointAgeAssurance.create({ data: { userId: user.id, sourceTenantId: 'gpoint-app-entry-age-v1', ageBand: 'adult',
        status: 'self_attested', method: 'self_attested', version: 1, assertedAt: new Date() } });
      const message = { chat: { id: channel.telegramChatId }, message_id: 1, caption: 'Hello', photo: [{ file_id: 'fixture' }] };
      const enqueue = async (id: number, edit=false) => { await enqueueSmartImport(db, { ...message, message_id: id, ...(edit ? { edit_date: 123, caption: 'Edited' } : {}) }, edit);
        return db.smartImportJob.findFirstOrThrow({ where: { channelId: channel.id, messageId: id }, orderBy: { createdAt: 'desc' } }); };
      // A scoped connection grant authorizes ordinary content without per-post approval.
      const unapproved = await enqueue(2);
      assert.equal((await processSmartImport(unapproved.id, deps)).status, 'DONE');
      const job = await enqueue(1);
      assert.equal((await enqueueSmartImport(db, message)).status, 'DUPLICATE');
      assert.equal((await processSmartImport(job.id, deps)).status, 'DONE');
      const post = await db.post.findFirstOrThrow({ where: { telegramChannelId: channel.id, telegramMessageId: 1 } });
      assert.equal(post.status, 'PUBLISHED');
      // Exercise the real provider adapter, validator and processor for ordinary media.
      for (const [messageId, mediaCategory, reasonCode, video] of [
        [30, 'NON_PERSON_PHOTO', 'FOOD_PHOTO', false], [31, 'NON_PERSON_PHOTO', 'NATURE_PHOTO', false],
        [32, 'PERSON_PHOTO', 'PORTRAIT_PHOTO', false], [33, 'NON_PERSON_PHOTO', 'CLOTHING_PHOTO', false],
        [34, 'PERSON_VIDEO', 'FASHION_VIDEO', true], [35, 'NON_PERSON_VIDEO', 'NATURE_VIDEO', true],
      ] as const) {
        const source = video ? { ...message, message_id: messageId, photo: undefined, video: { mime_type: 'video/mp4' } }
          : { ...message, message_id: messageId };
        await enqueueSmartImport(db, source);
        const ordinary = await db.smartImportJob.findFirstOrThrow({ where: { channelId: channel.id, messageId } });
        const provider = new SmartImportAnalyzer({ GPOINT_IMPORT_OPENROUTER_KEY: 'test',
          GPOINT_IMPORT_MODEL: 'deepseek/deepseek-v4.1-flash-1214', GPOINT_IMPORT_PROVIDER: 'test-provider',
          GPOINT_IMPORT_STRICT_ZDR_CONFIRMED: 'true' }, async (_url, init) => {
          const body = JSON.parse(String(init?.body));
          assert.match(body.messages[0].content, /Channel grant: public ordinary media, including fashion, lingerie or swimwear/);
          assert.doesNotMatch(body.messages[0].content, /Account age evidence/);
          return Response.json({ usage: { cost: .001 }, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
            decision: 'IMPORT', mediaCategory, acceptedMediaIds: [messageId + ':0'], rejectedMediaIds: [],
            reasonCode, scopeAssessment: 'ORDINARY', confidence: .99, sourceLanguage: 'en', cleanedText: 'Hello', englishText: 'Hello',
            safetyFlags: [], safetyAssessment: 'SAFE'
          }) } }] });
        });
        assert.equal((await processSmartImport(ordinary.id, { ...deps, frames: async () => [image], analyze: provider.analyze.bind(provider) })).status, 'DONE');
        const ordinaryPost = await db.post.findFirstOrThrow({ where: { telegramChannelId: channel.id, telegramMessageId: messageId } });
        assert.equal(ordinaryPost.status, 'PUBLISHED');
        assert.equal(ordinaryPost.telegramPublicationMode, i ? 'MINI_APP_ONLY' : 'MINI_APP_AND_WEB');
        assert.equal(await db.post.count({ where: { id: ordinaryPost.id, ...telegramMediaPost } }), 1);
        assert.equal(await db.post.count({ where: { id: ordinaryPost.id, ...webVisiblePost } }), i ? 0 : 1);
      }
      for (const [messageId, scopeAssessment] of [[36, 'PARTICIPANT_CONSENT_REQUIRED'], [37, 'UNCERTAIN']] as const) {
        const job = await enqueue(messageId);
        const provider = new SmartImportAnalyzer({ GPOINT_IMPORT_OPENROUTER_KEY: 'test',
          GPOINT_IMPORT_MODEL: 'deepseek/deepseek-v4.1-flash-1214', GPOINT_IMPORT_PROVIDER: 'test-provider',
          GPOINT_IMPORT_STRICT_ZDR_CONFIRMED: 'true' }, async () => Response.json({ usage: { cost: .001 }, choices: [{
            finish_reason: 'stop', message: { content: JSON.stringify({ decision: 'IMPORT', mediaCategory: 'PERSON_PHOTO',
              acceptedMediaIds: [messageId + ':0'], rejectedMediaIds: [], reasonCode: 'ORDINARY_CONTENT', scopeAssessment,
              confidence: .99, sourceLanguage: 'en', cleanedText: 'Hello', englishText: 'Hello', safetyFlags: [], safetyAssessment: 'SAFE' }) }
          }] }));
        assert.equal((await processSmartImport(job.id, { ...deps, analyze: provider.analyze.bind(provider) })).status, 'REVIEW');
        assert.equal(await db.post.count({ where: { telegramChannelId: channel.id, telegramMessageId: messageId } }), 0);
      }
      const edit = await enqueue(1, true);
      assert.equal((await db.post.findUniqueOrThrow({ where: { id: post.id } })).status, 'HIDDEN');
      assert.equal((await processSmartImport(edit.id, deps)).status, 'DONE');
      assert.equal((await enqueueSmartImport(db, { chat: message.chat, message_id: 1, edit_date: 124, text: 'Text replacement' }, true)).status, 'IGNORED');
      assert.equal((await db.post.findUniqueOrThrow({ where: { id: post.id } })).status, 'HIDDEN');
      const unsafe = await enqueue(3);
      assert.equal((await processSmartImport(unsafe.id, { ...deps, analyze: async (...args) => {
        const r = await deps.analyze(args[0], args[1], args[2]); return { ...r, analysis: { ...r.analysis, safetyAssessment: 'UNCERTAIN' as const } };
      } })).status, 'REVIEW');
      // Invalid provider output retains the known cost and stops without another call.
      const invalid = await enqueue(14); let invalidCalls = 0;
      const analyzer = new SmartImportAnalyzer({ GPOINT_IMPORT_OPENROUTER_KEY: 'test',
        GPOINT_IMPORT_MODEL: 'deepseek/deepseek-v4.1-flash-1214', GPOINT_IMPORT_PROVIDER: 'test-provider',
        GPOINT_IMPORT_STRICT_ZDR_CONFIRMED: 'true' }, async () => {
        invalidCalls++; return Response.json({ usage: { cost: .001 }, choices: [{ finish_reason: 'stop', message: { content: '{' } }] });
      });
      assert.equal((await processSmartImport(invalid.id, { ...deps, analyze: analyzer.analyze.bind(analyzer) })).status, 'REVIEW');
      const invalidJob = await db.smartImportJob.findUniqueOrThrow({ where: { id: invalid.id } });
      assert.equal(invalidJob.reason, 'analysis-invalid-json');
      assert.equal((invalidJob.usage as any).attempted, false);
      const invalidEvents = await db.productEvent.findMany({ where: { entityId: invalid.id, eventType: 'SMART_IMPORT_AI_COST' } });
      assert.equal(invalidEvents.length, 1);
      assert.equal((invalidEvents[0].metadataJson as any).state, 'SETTLED');
      assert.equal((invalidEvents[0].metadataJson as any).actual, .001);
      assert.equal(invalidCalls, 1);
      assert.equal(await db.post.count({ where: { telegramChannelId: channel.id, telegramMessageId: 14 } }), 0);
      for (const [messageId, decision, status] of [[15, 'REVIEW', 'REVIEW'], [16, 'SKIP', 'SKIPPED'], [17, 'BLOCK', 'SKIPPED']] as const) {
        const job = await enqueue(messageId); let requests = 0;
        const provider = new SmartImportAnalyzer({ GPOINT_IMPORT_OPENROUTER_KEY: 'test',
          GPOINT_IMPORT_MODEL: 'deepseek/deepseek-v4.1-flash-1214', GPOINT_IMPORT_PROVIDER: 'test-provider',
          GPOINT_IMPORT_STRICT_ZDR_CONFIRMED: 'true' }, async () => {
          requests++;
          return Response.json({ usage: { cost: .001 }, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
            decision, mediaCategory: 'PERSON_PHOTO', acceptedMediaIds: [], rejectedMediaIds: [messageId + ':0'],
            reasonCode: 'TEST_DECISION', scopeAssessment: 'UNCERTAIN', confidence: .95, sourceLanguage: 'en', cleanedText: 'Invented', englishText: 'Translation',
            safetyFlags: [], safetyAssessment: decision === 'BLOCK' ? 'BLOCKED' : 'UNCERTAIN',
          }) } }] });
        });
        assert.equal((await processSmartImport(job.id, { ...deps, analyze: provider.analyze.bind(provider) })).status, status);
        assert.equal(requests, 1);
        assert.equal(await db.post.count({ where: { telegramChannelId: channel.id, telegramMessageId: messageId } }), 0);
      }
      const failed = await enqueue(4); let attempts = 0;
      const failing = { ...deps, analyze: async () => { attempts++; throw Error('unknown provider outcome'); } };
      assert.equal((await processSmartImport(failed.id, failing)).status, 'REVIEW');
      assert.equal((await processSmartImport(failed.id, failing)).status, 'IGNORED'); assert.equal(attempts, 1);
      const fenced = await enqueue(6);
      const loseLease = { ...deps, analyze: async (...args: Parameters<typeof deps.analyze>) => {
        const result = await deps.analyze(...args);
        await db.smartImportJob.update({ where: { id: fenced.id }, data: { state: 'RETRY', leaseUntil: new Date(0) } });
        return result;
      } };
      assert.notEqual((await processSmartImport(fenced.id, loseLease)).status, 'DONE');
      assert.equal(await db.post.count({ where: { telegramChannelId: channel.id, telegramMessageId: 6 } }), 0);
      const textMessage = { chat: { id: channel.telegramChatId }, message_id: 7, text: 'Original text' };
      assert.equal((await enqueueSmartImport(db, textMessage)).status, 'IGNORED');
      assert.equal(await db.smartImportJob.count({ where: { channelId: channel.id, messageId: 7 } }), 0);
      assert.equal(await db.post.count({ where: { telegramChannelId: channel.id, telegramMessageId: 7 } }), 0);
      const videoMessage = { chat: { id: channel.telegramChatId }, message_id: 8, caption: 'Hello', video: { mime_type: 'video/mp4' } };
      await enqueueSmartImport(db, videoMessage);
      const videoJob = await db.smartImportJob.findFirstOrThrow({ where: { channelId: channel.id, messageId: 8 } });
      const videoDeps = { ...deps, frames: async () => Array.from({ length: 14 }, () => image),
        analyze: async (images: readonly Buffer[], source: string, ids: string[]) => {
          assert.ok(images.length <= 12); return deps.analyze(images, source, ids);
        } };
      assert.equal((await processSmartImport(videoJob.id, videoDeps)).status, 'DONE');
      assert.equal((await db.post.findFirstOrThrow({ where: { telegramChannelId: channel.id, telegramMessageId: 8 } })).type, 'VIDEO');
      for (const id of [20, 21]) await enqueueSmartImport(db, { ...message, message_id: id, media_group_id: 'album' });
      await db.smartImportJob.updateMany({ where: { channelId: channel.id, groupId: 'album' }, data: { nextAttemptAt: new Date(0) } });
      const albumJob = await db.smartImportJob.findFirstOrThrow({ where: { channelId: channel.id, messageId: 20 } });
      assert.equal((await processSmartImport(albumJob.id, deps)).status, 'DONE');
      const album = await db.post.findFirstOrThrow({ where: { telegramChannelId: channel.id, telegramMediaGroupId: 'album' }, include: { media: true } });
      assert.equal(album.media.length, 2);
      assert.equal(album.telegramPublicationMode, i ? 'MINI_APP_ONLY' : 'MINI_APP_AND_WEB');
      const budget = await enqueue(5); process.env.GPOINT_IMPORT_DAILY_BUDGET_USD = '0.01';
      assert.equal((await processSmartImport(budget.id, deps)).status, 'BUDGET_PAUSED');
      process.env.GPOINT_IMPORT_DAILY_BUDGET_USD = '1';
      // A historical grant explicitly covering participants allows the wider scope.
      await writeConsent(db, user.id, channel, new Date());
      for (const [messageId, scopeAssessment, expected] of [
        [38, 'PARTICIPANT_CONSENT_REQUIRED', 'DONE'], [39, 'UNCERTAIN', 'REVIEW'],
      ] as const) {
        const job = await enqueue(messageId);
        const analyzer = new SmartImportAnalyzer({ GPOINT_IMPORT_OPENROUTER_KEY: 'test',
          GPOINT_IMPORT_MODEL: 'deepseek/deepseek-v4.1-flash-1214', GPOINT_IMPORT_PROVIDER: 'test-provider',
          GPOINT_IMPORT_STRICT_ZDR_CONFIRMED: 'true' }, async () => Response.json({ usage: { cost: .001 }, choices: [{
            finish_reason: 'stop', message: { content: JSON.stringify({ decision: 'IMPORT', mediaCategory: 'PERSON_PHOTO',
              acceptedMediaIds: [messageId + ':0'], rejectedMediaIds: [], reasonCode: 'CREATOR_PHOTO', scopeAssessment,
              confidence: .99, sourceLanguage: 'en', cleanedText: 'Hello', englishText: 'Hello', safetyFlags: [], safetyAssessment: 'SAFE' }) }
          }] }));
        assert.equal((await processSmartImport(job.id, { ...deps, analyze: analyzer.analyze.bind(analyzer) })).status, expected);
        assert.equal(await db.post.count({ where: { telegramChannelId: channel.id, telegramMessageId: messageId } }), expected === 'DONE' ? 1 : 0);
      }

    }
    assert.equal(calls, 16);
  } finally {
    for (const f of fixtures) {
      const posts = await db.post.findMany({ where: { telegramChannelId: f.channel }, select: { id: true } });
      await db.moderationAction.deleteMany({ where: { targetId: { in: posts.map(p => p.id) } } });
      await db.postMedia.deleteMany({ where: { postId: { in: posts.map(p => p.id) } } });
      await db.postTranslation.deleteMany({ where: { postId: { in: posts.map(p => p.id) } } });
      await db.post.deleteMany({ where: { telegramChannelId: f.channel } });
      await db.smartImportJob.deleteMany({ where: { channelId: f.channel } });
      await db.productEvent.deleteMany({ where: { creatorId: f.creator } });
      await db.mediaAsset.deleteMany({ where: { creatorId: f.creator } });
      await db.telegramChannel.delete({ where: { id: f.channel } });
      await db.creatorOwner.deleteMany({ where: { creatorId: f.creator } });
      await db.creatorProfile.deleteMany({ where: { creatorId: f.creator } });
      await db.creator.delete({ where: { id: f.creator } });
      await db.gpointAgeAssurance.deleteMany({ where: { userId: f.user } });
      await db.user.delete({ where: { id: f.user } });
    }
    await db.$disconnect(); await rm(root, { recursive: true, force: true });
  }
});
