import test from 'node:test';
import './smart-import-consent.test.js';
import './smart-import-content-scope.test.js';
import './smart-import-reconnect.test.js';
import './app-age.test.js';
import assert from 'node:assert/strict';
import { SmartImportAnalyzer, smartImportScope } from '../src/smart-import-ai.js';
import { validateThematicAnalysis, validateContentAnalysis } from '../src/content-policy/index.js';
import { containsPrivateText, eligibleMessage, importVersion, preflightApproved, privateAnalysisText } from '../src/smart-import-queue.js';
import { imagePreview, videoFrames, downloadImportMedia, videoFrameCount, videoSampleTimes } from '../src/smart-import-media.js';
import sharp from 'sharp';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { privateBunnyStorageConfigured, deepSeekImageSafetyConfigured } from '../src/smart-import-processor.js';
import { automaticImportEnabled, automaticPublicationDecision } from '../src/smart-import-publication.js';
import { channelImportGrant, ordinaryChannelImportGrant, smartImportAuthorEvidence } from '../src/smart-import-evidence.js';

const channel = { status: 'CONNECTED', importPaused: false };
const message = { chat: { id: 1 }, message_id: 1, photo: [{}], caption: 'Hello' };
const result = { decision: 'IMPORT', mediaCategory: 'PERSON_PHOTO', acceptedMediaIds: ['1'], rejectedMediaIds: [],
  reasonCode: 'CREATOR_PHOTO', scopeAssessment: 'ORDINARY' as const, confidence: .95, sourceLanguage: 'en', cleanedText: 'Hello', englishText: 'Hello', safetyFlags: [], safetyAssessment: 'SAFE' };
test('non-import decisions discard accompanying captions without changing moderation', async () => {
  const env = { GPOINT_IMPORT_OPENROUTER_KEY: 'test', GPOINT_IMPORT_MODEL: 'deepseek/deepseek-v4.1-flash-1214',
    GPOINT_IMPORT_PROVIDER: 'test-provider', GPOINT_IMPORT_STRICT_ZDR_CONFIRMED: 'true' };
  for (const decision of ['REVIEW', 'SKIP', 'BLOCK'] as const) {
    let calls = 0;
    const fetcher: typeof fetch = async () => { calls++; return Response.json({ usage: { cost: .001 }, choices: [{ finish_reason: 'stop',
      message: { content: JSON.stringify({ ...result, decision, cleanedText: 'Invented', englishText: 'Translation',
        safetyAssessment: decision === 'BLOCK' ? 'BLOCKED' : 'UNCERTAIN', safetyFlags: ['OTHER_UNCERTAINTY'] }) } }] }); };
    const answer = await new SmartImportAnalyzer(env, fetcher).analyze([Buffer.from('fixture')], 'Hello', ['1'], false);
    assert.equal(answer.analysis.decision, decision);
    assert.equal(answer.analysis.safetyAssessment, decision === 'BLOCK' ? 'BLOCKED' : 'UNCERTAIN');
    assert.deepEqual(answer.analysis.safetyFlags, ['OTHER_UNCERTAINTY']);
    assert.equal(answer.analysis.cleanedText, '');
    assert.equal(answer.analysis.englishText, '');
    assert.equal(answer.costUsd, .001);
    assert.equal(calls, 1);
  }
  assert.throws(() => validateThematicAnalysis({ ...result, cleanedText: 'Invented' }, { mediaIds: ['1'], sourceText: 'Hello' }));
});

test('provider failures expose safe specific reasons and never retry', async () => {
  const env = { GPOINT_IMPORT_OPENROUTER_KEY: 'test', GPOINT_IMPORT_MODEL: 'deepseek/deepseek-v4.1-flash-1214',
    GPOINT_IMPORT_PROVIDER: 'test-provider', GPOINT_IMPORT_STRICT_ZDR_CONFIRMED: 'true' };
  const cases: { code: string; respond: () => Promise<Response> }[] = [
    { code: 'analysis-provider-network', respond: async () => { throw Error('private network detail'); } },
    { code: 'analysis-provider-http-503', respond: async () => new Response('private response', { status: 503 }) },
    { code: 'analysis-provider-incomplete', respond: async () => Response.json({ choices: [] }) },
    { code: 'analysis-cost-unknown', respond: async () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{}' } }] }) },
    { code: 'analysis-invalid-json', respond: async () => Response.json({ usage: { cost: .001 }, choices: [{ finish_reason: 'stop', message: { content: 'private invalid' } }] }) },
    { code: 'analysis-invalid-fields', respond: async () => Response.json({ usage: { cost: .001 }, choices: [{ finish_reason: 'stop', message: { content: '{}' } }] }) },
    { code: 'analysis-invalid-media', respond: async () => Response.json({ usage: { cost: .001 }, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ ...result, acceptedMediaIds: ['other'] }) } }] }) },
    { code: 'analysis-invalid-text', respond: async () => Response.json({ usage: { cost: .001 }, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ ...result, cleanedText: 'Invented' }) } }] }) },
  ];
  for (const { code, respond } of cases) {
    let calls = 0;
    const fetcher: typeof fetch = async () => { calls++; return respond(); };
    await assert.rejects(new SmartImportAnalyzer(env, fetcher).analyze([Buffer.from('fixture')], 'Hello', ['1'], false),
      (error: any) => error.code === code && !/private|Invented/.test(error.message));
    assert.equal(calls, 1);
  }
});
test('global routing is enabled independently of pilot lists', () => {
  assert.equal(smartImportScope({ GPOINT_SMART_IMPORT_ENABLED: 'true', GPOINT_IMPORT_SCOPE: 'consented-channels-v1' }), true);
  assert.equal(smartImportScope({ GPOINT_SMART_IMPORT_ENABLED: 'true' }), false);
  assert.equal(smartImportScope({ GPOINT_SMART_IMPORT_ENABLED: 'false' }), false);
});
test('local privacy screen detects sensitive text before analysis', () => {
  assert.equal(containsPrivateText('payment receipt 123'), true);
  for (const text of ['пароль', 'мой паспорт', 'чек перевода', 'БАНКОВСКИЕ РЕКВИЗИТЫ']) assert.equal(containsPrivateText(text), true);
  assert.equal(containsPrivateText('card 1234 5678 9012 3456'), true);
  assert.equal(containsPrivateText('мой паспорт'), true);
  assert.equal(containsPrivateText('Пароль: пример'), true);
  assert.equal(containsPrivateText('«банковские реквизиты»'), true);
  assert.equal(containsPrivateText('чек перевода'), true);
  assert.equal(containsPrivateText('паспортный стол'), false);
  assert.equal(containsPrivateText('A sunny afternoon ☀️'), false);
});
test('channel grants are scoped, current and cover future posts and participants', () => {
  const now = new Date('2026-01-02T00:00:00Z');
  const channel = { id: 'channel', creatorId: 'creator', telegramChatId: '-1', connectedAt: new Date('2026-01-01') };
  const grant = { creatorId: 'creator', channelId: 'channel', telegramChatId: '-1', connectedAt: channel.connectedAt.toISOString(),
    agreementVersion: 'v1', agreementUrl: 'https://example.test/terms', evidenceReference: 'verified-fixture', rights: true,
    aiProcessing: true, participantConsentAndAge: true, privacy: true, coversFuturePosts: true, expiresAt: '2026-02-01T00:00:00Z' };
  const env = { GPOINT_CREATOR_AGREEMENT_URL: grant.agreementUrl, GPOINT_CREATOR_AGREEMENT_VERSION: 'v1', GPOINT_IMPORT_CHANNEL_GRANT: JSON.stringify(grant) };
  const evidence = { adult: true, currentAgreementAccepted: true };
  assert.equal(channelImportGrant(channel, evidence, env, now), true);
  for (const change of [{ creatorId: 'other' }, { connectedAt: 'old' }, { participantConsentAndAge: false }, { coversFuturePosts: false },
    { aiProcessing: false }, { privacy: false }, { expiresAt: now.toISOString() }, { agreementVersion: 'v2' }])
    assert.equal(channelImportGrant(channel, evidence, { ...env, GPOINT_IMPORT_CHANNEL_GRANT: JSON.stringify({ ...grant, ...change }) }, now), false);
  assert.equal(channelImportGrant(channel, { ...evidence, adult: false }, env, now), false);
  assert.equal(channelImportGrant(channel, evidence, { ...env, GPOINT_IMPORT_CHANNEL_GRANT: '{' }, now), false);
});
test('author evidence reuses current verified age and exact agreement without asserting other participants', async () => {
  const now = new Date('2026-01-02T00:00:00Z');
  const env = { GPOINT_CREATOR_AGREEMENT_URL: 'https://example.test/terms', GPOINT_CREATOR_AGREEMENT_VERSION: 'v1' };
  let age: any = { userId: 'owner', ageBand: 'adult', status: 'verified', method: 'document', verifiedAt: new Date('2026-01-01'), expiresAt: null };
  let accepted = true;
  const tx = { creatorOwner: { findMany: async () => [{ userId: 'owner' }] },
    gpointAgeAssurance: { findMany: async () => [{ ...age, sourceTenantId: 'gpoint-app-entry-age-v1' }] },
    creatorAgreementAcceptance: { findMany: async ({ where }: any) => {
      assert.equal(where.version, 'v1'); assert.equal(where.documentUrl, 'https://example.test/terms');
      return accepted ? [{ userId: 'owner' }] : [];
    } } };
  assert.deepEqual(await smartImportAuthorEvidence(tx, 'creator', env, now), { adult: true, ageEvidence: 'VERIFIED', currentAgreementAccepted: true });
  accepted = false;
  age = { ...age, expiresAt: now };
  assert.deepEqual(await smartImportAuthorEvidence(tx, 'creator', env, now), { adult: false, ageEvidence: 'UNKNOWN', currentAgreementAccepted: false });
  assert.equal((await smartImportAuthorEvidence(tx, 'creator', {}, now)).currentAgreementAccepted, false);
});
test('automatic publication requires scoped authorization and approved image safety policy', () => {
  const analysis = validateThematicAnalysis(result, { mediaIds: ['1'], sourceText: 'Hello' });
  const input = { enabled: true, analysis, authorized: true, safetyPolicyApproved: true, hasVideo: false, allMediaAccepted: true };
  assert.equal(automaticImportEnabled({ GPOINT_SMART_IMPORT_ENABLED: 'true' }), false);
  assert.equal(automaticImportEnabled({ GPOINT_SMART_IMPORT_ENABLED: 'true', GPOINT_SMART_IMPORT_AUTOPUBLISH_ENABLED: 'true', GPOINT_IMPORT_SCOPE: 'consented-channels-v1' }), true);
  assert.equal(automaticPublicationDecision(input), 'PUBLISH');
  assert.equal(automaticPublicationDecision({ ...input, enabled: false }), 'REVIEW');
  assert.equal(automaticPublicationDecision({ ...input, hasVideo: true }), 'REVIEW');
  assert.equal(automaticPublicationDecision({ ...input, authorized: false }), 'REVIEW');
  assert.equal(automaticPublicationDecision({ ...input, safetyPolicyApproved: false }), 'REVIEW');
  assert.equal(automaticPublicationDecision({ ...input, allMediaAccepted: false }), 'REVIEW');
  assert.equal(automaticPublicationDecision({ ...input, analysis: { ...analysis, decision: 'BLOCK' } }), 'BLOCK');
  assert.equal(automaticPublicationDecision({ ...input, analysis: { ...analysis, decision: 'REVIEW' } }), 'REVIEW');
  assert.equal(automaticPublicationDecision({ ...input, analysis: { ...analysis, safetyAssessment: 'UNCERTAIN' } }), 'REVIEW');
  assert.equal(automaticPublicationDecision({ ...input, analysis: { ...analysis, safetyAssessment: 'BLOCKED' } }), 'BLOCK');
});
test('production storage guard requires HTTPS Bunny storage and signed CDN configuration', () => {
  const env = { MEDIA_STORAGE_PROVIDER: 's3', S3_ENDPOINT: 'https://storage.bunnycdn.com',
    S3_PUBLIC_BASE_URL: 'https://example.b-cdn.net', BUNNY_CDN_TOKEN_KEY: 'fixture' };
  assert.equal(privateBunnyStorageConfigured(env), true);
  for (const change of [{ S3_ENDPOINT: 'http://storage.bunnycdn.com' }, { S3_ENDPOINT: 'https://storage.bunnycdn.com.evil.test' },
    { S3_PUBLIC_BASE_URL: '' }, { BUNNY_CDN_TOKEN_KEY: '' }, { MEDIA_STORAGE_PROVIDER: 'local' }])
    assert.equal(privateBunnyStorageConfigured({ ...env, ...change }), false);
});
test('prefilter excludes notes, paused channels and opt-outs; identity is message based', () => {
  assert.equal(eligibleMessage(message, channel), true);
  assert.equal(eligibleMessage({ ...message, caption: 'Hello #other' }, channel), true);
  assert.equal(eligibleMessage(message, { ...channel, status: 'DISCONNECTED' }), false);
  assert.equal(eligibleMessage({ ...message, video_note: {} }, channel), false);
  assert.equal(eligibleMessage({ ...message, caption: '#nogpoint' }, channel), false);
  assert.equal(eligibleMessage(message, { ...channel, importPaused: true }), false);
  assert.notEqual(importVersion(message), importVersion({ ...message, caption: 'Changed' }));
});
test('only actual photos and videos qualify in either publication mode', () => {
  for (const publicationMode of ['MINI_APP_AND_WEB', 'MINI_APP_ONLY']) {
    const settings = { ...channel, publicationMode };
    for (const item of [
      { text: 'Hello' }, { caption: 'Hello', media_group_id: 'album' },
      { document: { mime_type: 'application/pdf' } }, { video: { mime_type: 'video/webm' } },
      { video_note: {}, video: { mime_type: 'video/mp4' } },
    ]) assert.equal(eligibleMessage({ ...message, photo: undefined, ...item }, settings), false);
    for (const item of [{ photo: [{}] }, { video: { mime_type: 'video/mp4' } },
      { photo: [{}], media_group_id: 'album' }, { video: { mime_type: 'video/mp4' }, media_group_id: 'album' }])
      assert.equal(eligibleMessage({ chat: { id: 1 }, message_id: 2, ...item }, settings), true);
  }
});
test('thematic validation does not grant publication or permit invented text', () => {
  const context = { mediaIds: ['1'], sourceText: 'Hello', rightsConfirmed: false, consentConfirmed: false, ageRequired: true, ageConfirmed: false, independentSafety: 'UNCERTAIN' as const };
  assert.equal(validateThematicAnalysis(result, context).decision, 'IMPORT');
  assert.throws(() => validateContentAnalysis(result, context));
  assert.throws(() => validateThematicAnalysis({ ...result, cleanedText: 'Invented' }, context));
  assert.throws(() => validateThematicAnalysis({ ...result, rejectedMediaIds: ['1'] }, context));
  assert.throws(() => validateThematicAnalysis({ ...result, safetyFlags: ['PRIVATE_DATA'] }, context));
});
test('single pinned ZDR request, no fallback on failure or refusal', async () => {
  let calls = 0;
  const env = { GPOINT_IMPORT_OPENROUTER_KEY: 'test', GPOINT_IMPORT_MODEL: 'deepseek/deepseek-v4.1-flash-1214', GPOINT_IMPORT_PROVIDER: 'test-provider', GPOINT_IMPORT_STRICT_ZDR_CONFIRMED: 'true' };
  const fetcher: typeof fetch = async (_url, init) => {
    calls++; const body = JSON.parse(String(init?.body));
    assert.deepEqual(body.provider.only, ['test-provider']); assert.equal(body.provider.zdr, true);
    assert.equal(body.provider.allow_fallbacks, false); assert.equal(body.messages[1].content.length, 2);
    return Response.json({ usage: { cost: 0.001 }, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] });
  };
  assert.equal((await new SmartImportAnalyzer(env, fetcher).analyze([Buffer.from('fixture')], 'Hello', ['1'], false)).analysis.decision, 'IMPORT');
  assert.equal(calls, 1);
  await assert.rejects(new SmartImportAnalyzer({ ...env, GPOINT_IMPORT_STRICT_ZDR_CONFIRMED: 'false' }, fetcher).analyze([Buffer.from('fixture')], 'Hello', ['1'], false));
  assert.equal(calls, 1);
  const fail: typeof fetch = async () => { calls++; return Response.json({ choices: [{ finish_reason: 'content_filter', message: {} }] }); };
  await assert.rejects(new SmartImportAnalyzer(env, fail).analyze([Buffer.from('fixture')], 'Hello', ['1'], false));
  assert.equal(calls, 2);
});
test('preflight approvals cannot be reused for another channel or edited message', () => {
  const job = { channelId: 'channel', version: importVersion(message), result: { preflight: { reviewer: 'admin', at: 'now', rights: true, consent: true, age: true, privacy: true, fullMediaReviewed: true, aiProcessing: true } } };
  assert.equal(preflightApproved(job, message), true);
  assert.equal(preflightApproved({ ...job, result: null }, message), false);
  assert.equal(preflightApproved(job, { ...message, caption: 'Changed' }), false);
});
test('analysis removes hidden links before offsets shift and preserves author wording', () => {
  const caption = 'More than a moment ✨\nVIP https://example.com';
  assert.equal(privateAnalysisText({ ...message, caption, caption_entities: [{ type: 'text_link', offset: 0, length: 4 }] }),
    'than a moment ✨\nVIP');
  assert.equal(privateAnalysisText({ ...message, caption: 'More than a moment ✨' }), 'More than a moment ✨');
});
test('unknown provider cost fails closed without a retry', async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] }); };
  const env = { GPOINT_IMPORT_OPENROUTER_KEY: 'test', GPOINT_IMPORT_MODEL: 'deepseek/deepseek-v4.1-flash-1214', GPOINT_IMPORT_PROVIDER: 'test-provider', GPOINT_IMPORT_STRICT_ZDR_CONFIRMED: 'true' };
  await assert.rejects(new SmartImportAnalyzer(env, fetcher).analyze([Buffer.from('fixture')], 'Hello', ['1'], false));
  assert.equal(calls, 1);
});
test('AI image preview is bounded and original remains unchanged', async () => {
  const original = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#444444' } }).png().toBuffer();
  const copy = Buffer.from(original);
  const preview = await imagePreview(original);
  const info = await sharp(preview).metadata();
  assert.equal(info.format, 'jpeg'); assert.equal(info.width, 768);
  assert.deepEqual(original, copy);
});
test('oversized Telegram media is rejected before network access', async () => {
  let called = false;
  await assert.rejects(downloadImportMedia({ ...message, video: { file_id: 'test', file_size: 21 * 1024 * 1024 } } as any,
    'fixture', async () => { called = true; throw Error(); }));
  assert.equal(called, false);
});
test('adaptive video sampling covers the duration and prefers nearby scene cuts', () => {
  assert.deepEqual([0, 15, 15.01, 60, 60.01, 120, 120.01].map(videoFrameCount), [0,4,8,8,12,12,0]);
  assert.deepEqual(videoSampleTimes(12, 4, [1.2, 8.8, 100]), [1.2,4.5,7.5,10.5]);
  const times = videoSampleTimes(120, 12, []);
  assert.equal(times.length, 12);
  assert.ok(times.every((t, i) => t > i * 10 && t < (i + 1) * 10));
});
test('FFmpeg samples video without modifying original', async t => {
  const execute = promisify(execFile);
  try { await execute('ffmpeg', ['-version']); await execute('ffprobe', ['-version']); }
  catch { t.skip('FFmpeg unavailable'); return; }
  const dir = await mkdtemp(join(tmpdir(), 'gpoint-ffmpeg-test-'));
  try {
    const path = join(dir, 'fixture.mp4');
    await execute('ffmpeg', ['-v','error','-f','lavfi','-i','color=c=gray:s=128x96:r=10','-t','2','-pix_fmt','yuv420p','-y',path]);
    const original = await readFile(path);
    const frames = await videoFrames(original);
    assert.equal(frames.length, 4);
    for (const frame of frames) assert.equal((await sharp(frame).metadata()).format, 'jpeg');
    assert.deepEqual(await readFile(path), original);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('ordinary image scope is separately authorized and never asserts verified age', () => {
  const now = new Date('2026-01-02T00:00:00Z');
  const channel = { id: 'channel', creatorId: 'creator', telegramChatId: '-1', connectedAt: new Date('2026-01-01') };
  const grant = { scope: 'ordinary-images-only', creatorId: 'creator', channelId: 'channel', telegramChatId: '-1',
    connectedAt: channel.connectedAt.toISOString(), evidenceReference: 'fixture', rights: true, aiProcessing: true,
    participantConsent: true, privacy: true, coversFuturePosts: true, expiresAt: '2026-02-01T00:00:00Z' };
  const env = { GPOINT_IMPORT_ORDINARY_CHANNEL_GRANT: JSON.stringify(grant) };
  assert.equal(ordinaryChannelImportGrant(channel, env, now), true);
  assert.equal(channelImportGrant(channel, { adult: false, currentAgreementAccepted: false }, env, now), false);
  for (const change of [{ scope: 'all-media' }, { creatorId: 'other' }, { channelId: 'other' },
    { telegramChatId: '-2' }, { connectedAt: 'wrong' }, { evidenceReference: '' }, { rights: false },
    { aiProcessing: false }, { participantConsent: false }, { privacy: false }, { coversFuturePosts: false },
    { expiresAt: now.toISOString() }]) {
    assert.equal(ordinaryChannelImportGrant(channel, { GPOINT_IMPORT_ORDINARY_CHANNEL_GRANT: JSON.stringify({ ...grant, ...change }) }, now), false);
  }
  assert.equal(ordinaryChannelImportGrant(channel, {}, now), false);
});
test('DeepSeek safety requires explicit approval and strict ZDR without a local detector', () => {
  const env = { GPOINT_IMPORT_IMAGE_SAFETY_POLICY_APPROVED: 'true', GPOINT_IMPORT_SAFETY_MODE: 'deepseek-policy-v1', GPOINT_IMPORT_STRICT_ZDR_CONFIRMED: 'true' };
  assert.equal(deepSeekImageSafetyConfigured(env), true);
  for (const key of Object.keys(env)) assert.equal(deepSeekImageSafetyConfigured({ ...env, [key]: 'false' }), false);
});
test('ordinary-only analysis passes the stored channel scope without duplicating classification rules', async () => {
  const env = { GPOINT_IMPORT_OPENROUTER_KEY: 'test', GPOINT_IMPORT_MODEL: 'deepseek/deepseek-v4.1-flash-1214',
    GPOINT_IMPORT_PROVIDER: 'test-provider', GPOINT_IMPORT_STRICT_ZDR_CONFIRMED: 'true' };
  const fetcher: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    assert.match(body.messages[0].content, /Channel grant: ordinary images only/);
    assert.match(body.messages[0].content, /contains no participant age or consent attestation/i);
    assert.doesNotMatch(body.messages[0].content, /ORDINARY CONTENT ONLY/);
    assert.match(body.messages[0].content, /Block explicit pornography/);
    assert.equal(body.provider.zdr, true);
    assert.equal(body.provider.data_collection, 'deny');
    assert.equal(body.provider.allow_fallbacks, false);
    return Response.json({ usage: { cost: 0.001 }, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] });
  };
  assert.equal((await new SmartImportAnalyzer(env, fetcher).analyze([Buffer.from('fixture')], 'Hello', ['1'], false, true)).analysis.decision, 'IMPORT');
});

test('broad channel rights are scoped separately from participant consent requirements', async () => {
  const env = { GPOINT_IMPORT_OPENROUTER_KEY: 'test', GPOINT_IMPORT_MODEL: 'deepseek/deepseek-v4.1-flash-1214',
    GPOINT_IMPORT_PROVIDER: 'test-provider', GPOINT_IMPORT_STRICT_ZDR_CONFIRMED: 'true' };
  const fetcher: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    assert.match(body.messages[0].content, /Channel grant: public ordinary media, including fashion, lingerie or swimwear/);
    assert.match(body.messages[0].content, /contains no participant age or consent attestation/i);
    assert.match(body.messages[0].content, /scopeAssessment/);
    assert.match(body.messages[0].content, /only when the content meets the genuinely sexual or intimate criteria above/);
    assert.match(body.messages[0].content, /Use UNCERTAIN only when concrete context prevents that classification/);
    assert.match(body.messages[0].content, /Block explicit pornography/);
    assert.doesNotMatch(body.messages[0].content, /Historical ordinary-images-only scope/);
    return Response.json({ usage: { cost: 0.001 }, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ ...result, reasonCode: 'ORDINARY_CONTENT' }) } }] });
  };
  assert.equal((await new SmartImportAnalyzer(env, fetcher).analyze([Buffer.from('fixture')], 'Hello', ['1'], false, true, true)).analysis.reasonCode, 'ORDINARY_CONTENT');
});

test('text-only is excluded and captionless media validates without inventing captions', () => {
  assert.equal(eligibleMessage({ chat: { id: 1 }, message_id: 2, text: 'Hello' }, channel), false);
  assert.equal(eligibleMessage({ chat: { id: 1 }, message_id: 2, video_note: {}, text: 'Hello' }, channel), false);
  assert.throws(() => validateThematicAnalysis({ ...result, mediaCategory: 'TEXT', acceptedMediaIds: [] }, { mediaIds: [], sourceText: 'Hello' }));
  assert.equal(validateThematicAnalysis({ ...result, cleanedText: '', englishText: '' }, { mediaIds: ['1'], sourceText: '' }).decision, 'IMPORT');
  assert.throws(() => validateThematicAnalysis(result, { mediaIds: ['1'], sourceText: '' }));
});
test('video requires full coverage and explicit safe result', () => {
  const analysis = validateThematicAnalysis(result, { mediaIds: ['1'], sourceText: 'Hello' });
  const input = { enabled: true, authorized: true, safetyPolicyApproved: true, hasVideo: true, allMediaAccepted: true, analysis };
  assert.equal(automaticPublicationDecision({ ...input, fullVideoSafetyVerified: true }), 'PUBLISH');
  assert.equal(automaticPublicationDecision({ ...input, fullVideoSafetyVerified: false }), 'REVIEW');
  assert.equal(automaticPublicationDecision({ ...input, fullVideoSafetyVerified: true, analysis: { ...analysis, safetyAssessment: 'UNCERTAIN' } }), 'REVIEW');
});
test('full video decoding retains all frames and the source', async t => {
  const execute = promisify(execFile);
  try { await execute('ffmpeg', ['-version']); } catch { t.skip('FFmpeg unavailable'); return; }
  const { videoFullFrames } = await import('../src/smart-import-media.js');
  const dir = await mkdtemp(join(tmpdir(), 'gpoint-full-test-'));
  try {
    const path = join(dir, 'fixture.mp4');
    await execute('ffmpeg', ['-v','error','-f','lavfi','-i','testsrc2=s=128x96:r=10','-t','2','-pix_fmt','yuv420p','-y',path]);
    const original = await readFile(path);
    assert.equal((await videoFullFrames(original)).length, 20);
    assert.deepEqual(await readFile(path), original);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
