import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { bootstrap } from '../src/main.js';
import { createSession, createVerifiedTelegramTestSession } from '../src/session.js';
import { reserveMyAiTestChatTurn, settleMyAiTestChatTurn, MyAiTestChatQuotaError } from '../src/my-ai-test-chat.js';
import { erosGenomeIdentityFor, erosIdentityFor, erosGenomeCardFor } from '../src/eros-adapter.js';
import { lockCreatorChannelSlug } from '../src/telegram-channel-slug-lock.js';

const prisma = new PrismaClient();
const port = Number(process.env.GPOINT_TEST_API_PORT ?? 3012);
const base = `http://127.0.0.1:${port}`;
let app: Awaited<ReturnType<typeof bootstrap>>;
let creatorToken = '';
let otherToken = '';
let creatorId = '';
let otherId = '';

test('creator channel slug lock is readable by Prisma and held for the transaction', async () => {
  await prisma.$transaction(async tx => {
    await lockCreatorChannelSlug(tx, 'integration-test');
    const locks = await tx.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND granted`;
    assert.ok(locks[0].count > 0n);
  });
});

async function call(path: string, token: string, method = 'GET', body?: unknown) {
  const headers: Record<string, string> = { authorization: `Bearer ${token}` }; if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data: any = null; try { data = await response.json(); } catch { /* empty */ }
  return { response, data };
}

before(async () => {
  process.env.API_PORT = String(port);
  process.env.DEV_BROWSER_AUTH = 'true';
  app = await bootstrap();
  const stamp = BigInt(Date.now());
  const a = await prisma.user.create({ data: { telegramUserId: stamp + 101n, firstName: 'E2E Creator A' } });
  const b = await prisma.user.create({ data: { telegramUserId: stamp + 102n, firstName: 'E2E Creator B' } });
  creatorToken = createSession(a.id); otherToken = createSession(b.id);
  const ca = await call('/creator/onboarding', creatorToken, 'POST', { displayName: 'E2E Creator A', slug: `e2e-a-${stamp}`, bio: 'integration' });
  const cb = await call('/creator/onboarding', otherToken, 'POST', { displayName: 'E2E Creator B', slug: `e2e-b-${stamp}`, bio: 'integration' });
  assert.equal(ca.response.status, 201); assert.equal(cb.response.status, 201);
  creatorId = ca.data.creator.id; otherId = cb.data.creator.id;
});

test('local browser dev auth issues a normal session only for loopback origin', async () => {
  const response = await fetch(`${base}/auth/browser`, { method: 'POST', headers: { origin: 'http://localhost:5184' } });
  const data = await response.json() as { accessToken?: string; user?: unknown };
  assert.equal(response.status, 201); assert.ok(data.accessToken); assert.equal(data.user, undefined);
  const me = await call('/me', data.accessToken!);
  assert.equal(me.response.status, 200); assert.match(me.data.username, /^[a-z0-9]+(?:-[a-z0-9]+)*$/); assert.ok(me.data.displayName); assert.ok(me.data.initials); assert.equal(typeof me.data.avatarColor, 'number');
  assert.equal('telegramUsername' in me.data, false); assert.equal('firstName' in me.data, false); assert.equal('lastName' in me.data, false); assert.equal('telegramUserId' in me.data, false);
  const same = await call('/me', data.accessToken!);
  assert.equal(same.data.id, me.data.id); assert.equal(same.data.username, me.data.username); assert.equal(same.data.displayName, me.data.displayName);
  const external = await fetch(`${base}/auth/browser`, { method: 'POST', headers: { origin: 'https://example.com' } });
  assert.equal(external.status, 401);
});

test('GPoint identity edits are owner-scoped, moderated, stable and case-insensitively unique', async () => {
  const aBefore = await call('/me', creatorToken);
  const bBefore = await call('/me', otherToken);
  assert.equal(aBefore.response.status, 200); assert.equal(bBefore.response.status, 200);
  const renamed = await call('/me/profile', creatorToken, 'PATCH', { displayName: 'Velvet Harbor' });
  assert.equal(renamed.response.status, 200); assert.equal(renamed.data.displayName, 'Velvet Harbor');
  assert.equal(renamed.data.username, aBefore.data.username, 'changing display name must not change the handle');
  const reserved = await call('/me/profile', creatorToken, 'PATCH', { displayName: 'GPoint Official' });
  assert.equal(reserved.response.status, 400); assert.equal(reserved.data.code, 'reserved_display_name');
  const requestedHandle = `identity-${Date.now()}-${Math.floor(Math.random() * 1000)}`.slice(0, 32);
  const [first, second] = await Promise.all([
    call('/me/profile', creatorToken, 'PATCH', { username: requestedHandle }),
    call('/me/profile', otherToken, 'PATCH', { username: `@${requestedHandle.toUpperCase()}` }),
  ]);
  assert.deepEqual([first.response.status, second.response.status].sort(), [200, 409]);
  const finalA = await call('/me', creatorToken);
  assert.equal(finalA.data.id, aBefore.data.id); assert.equal(finalA.data.displayName, 'Velvet Harbor');
  const finalB = await call('/me', otherToken);
  const winningIdentity = first.response.status === 200 ? finalA.data : finalB.data;
  const unchangedIdentity = first.response.status === 200 ? finalB.data : finalA.data;
  assert.equal(winningIdentity.username, requestedHandle);
  assert.equal(unchangedIdentity.username, first.response.status === 200 ? bBefore.data.username : aBefore.data.username);
});

after(async () => { await app?.close(); await prisma.$disconnect(); });

test('creator onboarding persists ownership and foreign media is rejected', async () => {
  const me = await call('/creator/me', creatorToken);
  assert.equal(me.response.status, 200); assert.equal(me.data.creator.status, 'DRAFT');
  const intent = await call('/creator/me/media/intent', otherToken, 'POST', { kind: 'IMAGE', mimeType: 'image/jpeg', fileSize: 4 });
  assert.equal(intent.response.status, 201); assert.match(intent.data.uploadUrl, new RegExp(`^/creator/me/media/${intent.data.mediaId}/data$`));
  const put = await call(intent.data.uploadUrl, otherToken, 'POST', { dataBase64: Buffer.from([255, 216, 255, 217]).toString('base64') });
  assert.equal(put.response.status, 201); assert.equal(put.data.status, 'UPLOADED');
  const ready = await call(`/creator/me/media/${intent.data.mediaId}/finalize`, otherToken, 'POST');
  assert.equal(ready.response.status, 201, JSON.stringify(ready.data)); assert.equal(ready.data.status, 'READY');
  const avatar = await call('/creator/me/profile', creatorToken, 'PATCH', { avatarMediaId: intent.data.mediaId });
  const post = await call('/creator/me/posts', creatorToken, 'POST', { type: 'IMAGE', caption: 'foreign', mediaIds: [intent.data.mediaId] });
  const reel = await call('/creator/me/reels', creatorToken, 'POST', { caption: 'foreign', mediaIds: [intent.data.mediaId] });
  const foreignDelete = await call(`/creator/me/media/${intent.data.mediaId}`, creatorToken, 'DELETE');
  assert.equal(avatar.response.status, 400); assert.equal(post.response.status, 400); assert.equal(reel.response.status, 400); assert.equal(foreignDelete.response.status, 404);
  const persisted = await prisma.mediaAsset.findUnique({ where: { id: intent.data.mediaId } });
  assert.equal(persisted?.creatorId, otherId); assert.equal(persisted?.status, 'READY'); assert.notEqual(creatorId, otherId);
});

test('creator persona authoring is owner-scoped and reports whether an existing Eros mapping can sync', async () => {
  const own = await call(`/creator/me/persona-genome?creatorId=${encodeURIComponent(creatorId)}`, creatorToken);
  assert.equal(own.response.status, 200);
  assert.equal(own.data.creatorId, creatorId);
  assert.equal(own.data.provisioned, false);
  assert.equal(own.data.provisioning, false);

  const personas = await call('/creator/me/personas', creatorToken);
  assert.equal(personas.response.status, 200);
  assert.ok(personas.data.items.some((persona: any) => persona.id === creatorId && persona.telegramConnected === false));

  const foreignRead = await call(`/creator/me/persona-genome?creatorId=${encodeURIComponent(otherId)}`, creatorToken);
  assert.equal(foreignRead.response.status, 404);
  const foreignWrite = await call('/creator/me/persona-genome', creatorToken, 'PATCH', {
    creatorId: otherId,
    card: { spec: 'eros-character', spec_version: '1.1', data: { name: 'Should not save', system_prompt: 'Keep existing.', tip_personality: null, art_metadata: {} } },
  });
  assert.equal(foreignWrite.response.status, 404);
  const otherStillOwnsIt = await call(`/creator/me/persona-genome?creatorId=${encodeURIComponent(otherId)}`, otherToken);
  assert.equal(otherStillOwnsIt.response.status, 200);
  assert.equal(otherStillOwnsIt.data.creatorId, otherId);
  assert.equal(otherStillOwnsIt.data.card, null);

  const legacyGenomeId = randomUUID();
  await prisma.creatorProfile.update({ where: { creatorId }, data: { erosGenomeId: legacyGenomeId } });
  const legacy = await call(`/creator/me/persona-genome?creatorId=${encodeURIComponent(creatorId)}`, creatorToken);
  assert.equal(legacy.response.status, 200);
  assert.equal(legacy.data.provisioningAvailable, false);
  const legacySave = await call('/creator/me/persona-genome', creatorToken, 'PATCH', {
    creatorId,
    card: { spec: 'eros-character', spec_version: '1.1', data: { name: 'Saved locally', system_prompt: 'Preserve this identity.', tip_personality: null, art_metadata: {} } },
  });
  assert.equal(legacySave.response.status, 200);
  assert.equal(legacySave.data.saved, true);
  assert.equal(legacySave.data.queuedForErosSync, false);
  assert.equal(legacySave.data.provisioningAvailable, false);
  assert.equal((await prisma.creatorProfile.findUnique({ where: { creatorId }, select: { erosGenomeId: true } }))?.erosGenomeId, legacyGenomeId);
  assert.equal(await prisma.erosGenomeProvisioningJob.findUnique({ where: { creatorId } }), null);
  const canonicalGenomeId = erosGenomeIdentityFor(creatorId);
  await prisma.creatorProfile.update({ where: { creatorId }, data: { erosGenomeId: canonicalGenomeId } });
  const canonicalSave = await call('/creator/me/persona-genome', creatorToken, 'PATCH', {
    creatorId,
    card: { spec: 'eros-character', spec_version: '1.1', data: { name: 'Queued', system_prompt: 'Preserve this identity.', tip_personality: null, art_metadata: {} } },
  });
  assert.equal(canonicalSave.response.status, 200);
  assert.equal(canonicalSave.data.queuedForErosSync, true);
  assert.equal(canonicalSave.data.provisioningAvailable, true);
  assert.ok(await prisma.erosGenomeProvisioningJob.findUnique({ where: { creatorId } }));
});

test('unsupported and oversized media are rejected by the real API', async () => {
  const badMime = await call('/creator/me/media/intent', creatorToken, 'POST', { kind: 'IMAGE', mimeType: 'application/pdf', fileSize: 4 });
  const hugeImage = await call('/creator/me/media/intent', creatorToken, 'POST', { kind: 'IMAGE', mimeType: 'image/png', fileSize: 10 * 1024 * 1024 + 1 });
  const hugeVideo = await call('/creator/me/media/intent', creatorToken, 'POST', { kind: 'VIDEO', mimeType: 'video/mp4', fileSize: 50 * 1024 * 1024 + 1 });
  assert.equal(badMime.response.status, 400); assert.equal(hugeImage.response.status, 400); assert.equal(hugeVideo.response.status, 400);
});

test('model profiles report ownership of the opened creator for viewers and owners', async () => {
  const suffix = randomUUID();
  const stamp = BigInt(Date.now()) * 1_000n;
  const users = await Promise.all([801n, 802n, 803n].map(n =>
    prisma.user.create({ data: { telegramUserId: stamp + n } })));
  const creators = await Promise.all(['a', 'b'].map(label =>
    prisma.creator.create({ data: { displayName: 'Profile fixture ' + label, slug: `profile-${label}-${suffix}`,
      profile: { create: { status: 'APPROVED', isTestPersona: false } } } })));
  try {
    await prisma.creatorOwner.createMany({ data: [
      { creatorId: creators[0].id, userId: users[0].id },
      { creatorId: creators[1].id, userId: users[1].id },
    ] });
    const [owner, otherOwner, viewer] = users.map(user => createSession(user.id));
    const viewerMe = await call('/creator/me', viewer);
    const otherOwnerMe = await call('/creator/me', otherOwner);
    const ownerMe = await call('/creator/me', owner);
    const unauthenticatedMe = await call('/creator/me', '');
    for (const result of [viewerMe, otherOwnerMe, ownerMe]) assert.equal(result.response.status, 200);
    assert.equal(viewerMe.data.creator, null);
    assert.equal(otherOwnerMe.data.creator.id, creators[1].id);
    assert.equal(ownerMe.data.creator.id, creators[0].id);
    assert.equal(unauthenticatedMe.response.status, 401);
    for (const [token, owns] of [[viewer, false], [otherOwner, false], [owner, true], ['', null]] as const) {
      const result = await call(`/creators/${creators[0].slug}`, token);
      assert.equal(result.response.status, 200);
      assert.match(result.response.headers.get('cache-control') ?? '', /no-store/);
      assert.equal(result.data.viewerOwnsCreator, owns);
    }
  } finally {
    const creatorIds = creators.map(c => c.id);
    await prisma.productEvent.deleteMany({ where: { creatorId: { in: creatorIds } } });
    await prisma.creatorOwner.deleteMany({ where: { creatorId: { in: creatorIds } } });
    await prisma.creatorProfile.deleteMany({ where: { creatorId: { in: creatorIds } } });
    await prisma.creator.deleteMany({ where: { id: { in: creatorIds } } });
    await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } });
  }
});

test('Creator Messages reads complete EROS text history for the mapped owned persona without subscriber-date filtering', async () => {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  const ownerA = await prisma.user.create({ data: { telegramUserId: BigInt(Date.now()) * 1_000n + 701n, firstName: 'Synthetic Owner A' } });
  const ownerB = await prisma.user.create({ data: { telegramUserId: BigInt(Date.now()) * 1_000n + 702n, firstName: 'Synthetic Owner B' } });
  const subscriber = await prisma.user.create({ data: { id: randomUUID(), telegramUserId: BigInt(Date.now()) * 1_000n + 703n, firstName: 'Synthetic Subscriber' } });
  const onboardingUser = await prisma.user.create({ data: { telegramUserId: BigInt(Date.now()) * 1_000n + 704n, firstName: 'Synthetic Policy User' } });
  const newSubscriber = await prisma.user.create({ data: { id: randomUUID(), telegramUserId: BigInt(Date.now()) * 1_000n + 705n, firstName: 'Synthetic New Subscriber' } });
  const creatorA = await prisma.creator.create({ data: { displayName: 'Synthetic Persona A', slug: `cm-a-${suffix}` } });
  const creatorB = await prisma.creator.create({ data: { displayName: 'Synthetic Persona B', slug: `cm-b-${suffix}` } });
  await prisma.creatorProfile.createMany({ data: [
    { creatorId: creatorA.id, status: 'APPROVED', isTestPersona: false },
    { creatorId: creatorB.id, status: 'APPROVED', isTestPersona: false },
  ] });
  await prisma.creatorOwner.createMany({ data: [
    { creatorId: creatorA.id, userId: ownerA.id, role: 'OWNER' },
    { creatorId: creatorA.id, userId: onboardingUser.id, role: 'OWNER' },
    { creatorId: creatorB.id, userId: ownerB.id, role: 'OWNER' },
  ] });
  const instanceA = randomUUID();
  const instanceB = randomUUID();
  await prisma.erosRelationshipMapping.createMany({ data: [
    { userId: subscriber.id, creatorId: creatorA.id, instanceId: instanceA },
    { userId: subscriber.id, creatorId: creatorB.id, instanceId: instanceB },
  ] });
  const tokenA = createSession(ownerA.id);
  const tokenB = createSession(ownerB.id);
  const identityA = erosIdentityFor({ userId: subscriber.id, creatorId: creatorA.id }).userId;
  const identityB = erosIdentityFor({ userId: subscriber.id, creatorId: creatorB.id }).userId;
  const identityNew = erosIdentityFor({ userId: newSubscriber.id, creatorId: creatorA.id }).userId;
  const sessionA1 = randomUUID();
  const sessionA2 = randomUUID();
  const sessionAOld = randomUUID();
  const sessionAVoice = randomUUID();
  const sessionAForeign = randomUUID();
  const sessionB = randomUUID();
  const sessionNew = randomUUID();
  const instanceNew = randomUUID();
  const oldMessageId = 'synthetic-old-boundary-message';
  const policyTenantId = randomUUID();
  const policyProfileId = randomUUID();
  const erosCalls: Array<{ method: string; path: string }> = [];
  const previousFetch = globalThis.fetch;
  const envNames = ['EROS_ENABLED', 'EROS_SERVICE_URL', 'EROS_JWT_SECRET', 'GPOINT_CHAT_POLICY_TENANT_ID', 'GPOINT_CREATOR_MESSAGES_ENABLED', 'GPOINT_CREATOR_MESSAGES_POLICY_VERSION', 'GPOINT_CREATOR_MESSAGES_HISTORY_FROM', 'GPOINT_TERMS_URL', 'GPOINT_PRIVACY_URL', 'GPOINT_CREATOR_MESSAGES_TEST_MODE', 'GPOINT_CREATOR_MESSAGES_TEST_USER_IDS'];
  const previousEnv = new Map(envNames.map((name) => [name, process.env[name]]));
  process.env.EROS_ENABLED = 'true';
  process.env.EROS_SERVICE_URL = 'http://127.0.0.1:3013';
  process.env.EROS_JWT_SECRET = 'synthetic-creator-messages-test-secret-32-bytes-minimum';
  process.env.GPOINT_CHAT_POLICY_TENANT_ID = policyTenantId;
  process.env.GPOINT_CREATOR_MESSAGES_ENABLED = 'true';
  process.env.GPOINT_CREATOR_MESSAGES_POLICY_VERSION = 'synthetic-test-v1';
  delete process.env.GPOINT_CREATOR_MESSAGES_HISTORY_FROM;
  process.env.GPOINT_TERMS_URL = 'https://gpoint.example/terms';
  process.env.GPOINT_PRIVACY_URL = 'https://gpoint.example/privacy';
  await prisma.gpointChatPolicyProfile.create({ data: {
    id: policyProfileId, sourceTenantId: policyTenantId, version: 1, termsVersion: 'synthetic-terms-v1',
    privacyVersion: 'synthetic-test-v1', status: 'active', effectiveFrom: new Date('2026-01-01T00:00:00Z'),
    rules: { minimum_age: 18, ai_disclosure_required: true, self_attestation_allowed: true },
  } });
  const policyAcceptedAt = new Date();
  await prisma.gpointAgeAssurance.createMany({ data: [ownerA.id, ownerB.id, onboardingUser.id].map((userId) => ({
    id: randomUUID(), sourceTenantId: policyTenantId, userId, ageBand: 'adult', status: 'verified', method: 'document',
    verifiedAt: policyAcceptedAt, version: 1,
  })) });
  await prisma.gpointChatConsent.createMany({ data: [ownerA.id, ownerB.id].flatMap((userId) => [
    { id: randomUUID(), sourceTenantId: policyTenantId, userId, purpose: 'terms_of_use', grantedAt: policyAcceptedAt, policyVersion: 'synthetic-terms-v1' },
    { id: randomUUID(), sourceTenantId: policyTenantId, userId, purpose: 'privacy_policy', grantedAt: policyAcceptedAt, policyVersion: 'synthetic-test-v1' },
  ]) });
  await prisma.gpointAiDisclosureReceipt.createMany({ data: [ownerA.id, ownerB.id].map((userId) => ({
    id: randomUUID(), sourceTenantId: policyTenantId, userId, policyProfileId, policyVersion: 1,
    channel: 'gpoint_creator_policy_notice', receiptKey: randomUUID(), displayedAt: policyAcceptedAt,
    memoryOptIn: false, memoryOptInAt: null,
  })) });
  const onboardingToken = createSession(onboardingUser.id);
  const currentPolicy = await call('/age-assurance/state', onboardingToken);
  assert.equal(currentPolicy.response.status, 200);
  assert.equal(currentPolicy.data.creatorPolicyNotice.accepted, false);
  const acceptance = { termsAccepted: true, privacyAccepted: true, termsVersion: 'synthetic-terms-v1', privacyVersion: 'synthetic-test-v1', disclosureVersion: 1 };
  const acceptedPolicy = await call('/age-assurance/policy-acceptance', onboardingToken, 'POST', acceptance);
  assert.equal(acceptedPolicy.response.status, 201);
  assert.equal(acceptedPolicy.data.accepted, true);
  const repeatedAcceptance = await call('/age-assurance/policy-acceptance', onboardingToken, 'POST', acceptance);
  assert.equal(repeatedAcceptance.response.status, 201);
  assert.equal(repeatedAcceptance.data.accepted, true);
  assert.equal(await prisma.gpointChatConsent.count({ where: { userId: onboardingUser.id, sourceTenantId: policyTenantId } }), 2);
  assert.equal(await prisma.gpointChatConsent.count({ where: { userId: onboardingUser.id, purpose: { in: ['chat_history', 'long_term_memory'] } } }), 0);
  const onboardingReceipt = await prisma.gpointAiDisclosureReceipt.findFirst({ where: { userId: onboardingUser.id, policyProfileId } });
  assert.equal(onboardingReceipt?.memoryOptIn, false);
  assert.equal(onboardingReceipt?.memoryOptInAt, null);
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== 'http://127.0.0.1:3013') return previousFetch(input, init);
    const method = String(init?.method ?? 'GET').toUpperCase();
    erosCalls.push({ method, path: url.pathname });
    const sessionsMatch = /^\/comp\/chat\/([^/]+)\/sessions$/.exec(url.pathname);
    if (sessionsMatch) {
      const requestedIdentity = decodeURIComponent(sessionsMatch[1]);
      if (requestedIdentity === identityA) return Response.json({ sessions: [
        { session_id: sessionA1, instance_id: instanceA, channel: 'text', last_active_at: '2026-12-05T12:00:00.000Z' },
        { session_id: sessionA2, instance_id: instanceA, channel: 'text', last_active_at: '2026-12-04T12:00:00.000Z' },
        { session_id: sessionAOld, instance_id: instanceA, channel: 'text', last_active_at: '2026-11-30T23:59:59.999Z' },
        { session_id: sessionAVoice, instance_id: instanceA, channel: 'voice', last_active_at: '2026-12-05T13:00:00.000Z' },
        { session_id: sessionAForeign, instance_id: instanceB, channel: 'text', last_active_at: '2026-12-05T14:00:00.000Z' },
      ] });
      if (requestedIdentity === identityB) return Response.json({ sessions: [
        { session_id: sessionB, instance_id: instanceB, channel: 'text', last_active_at: '2026-12-05T12:00:00.000Z' },
      ] });
      if (requestedIdentity === identityNew) return Response.json({ sessions: [
        { session_id: sessionNew, instance_id: instanceNew, channel: 'text', last_active_at: '2026-12-06T12:00:00.000Z' },
      ] });
      return Response.json({ sessions: [] });
    }
    const historyMatch = /^\/bff\/v1\/comp\/chat\/([^/]+)\/history$/.exec(url.pathname);
    if (historyMatch) {
      const sessionId = decodeURIComponent(historyMatch[1]);
      if (sessionId === sessionA1) {
        const messages = url.searchParams.get('limit') === '1' ? [
          { id: 'synthetic-latest-message', role: 'assistant', content: 'Synthetic preview', sent_at: '2026-12-05T12:00:00.000Z' },
        ] : [
          { id: 'synthetic-recent-user', role: 'user', content: 'Synthetic recent message', sent_at: '2026-12-02T10:00:00.000Z' },
          { id: 'synthetic-recent-assistant', role: 'assistant', content: 'Synthetic recent reply', sent_at: '2026-12-02T10:01:00.000Z' },
          { id: oldMessageId, role: 'user', content: 'Synthetic pre-effective-date history', sent_at: '2026-11-30T23:59:59.999Z' },
        ];
        return Response.json({ messages, total: messages.length });
      }
      if (sessionId === sessionA2 || sessionId === sessionB) {
        const messages = [{ id: 'synthetic-second-session-message', role: 'user', content: 'Synthetic second session', sent_at: '2026-12-04T12:00:00.000Z' }];
        return Response.json({ messages, total: messages.length });
      }
      if (sessionId === sessionNew) {
        const messages = [{ id: 'synthetic-new-message', role: 'assistant', content: 'Synthetic new conversation', sent_at: '2026-12-06T12:00:00.000Z' }];
        return Response.json({ messages, total: messages.length });
      }
      return Response.json({ messages: [], total: 0 });
    }
    return Response.json({ code: 'unexpected_synthetic_request' }, { status: 404 });
  };
  try {
    const messageStateCountBefore = await prisma.erosAssistantMessageState.count({ where: { userId: subscriber.id, creatorId: creatorA.id } });
    const inbox = await call('/creator/me/messages', tokenA);
    assert.equal(inbox.response.status, 200, JSON.stringify(inbox.data));
    assert.equal(inbox.data.items.length, 1);
    assert.equal(inbox.data.items[0].id, sessionA1);
    assert.equal(inbox.data.items[0].sessionCount, 3);
    assert.equal(inbox.data.items[0].lastMessagePreview, 'Synthetic preview');
    assert.notEqual(inbox.data.items[0].subscriberName, 'Synthetic Subscriber');
    assert.doesNotMatch(JSON.stringify(inbox.data.items[0]), /telegramUsername|telegramUserId|firstName|lastName/);

    const sessions = await call(`/creator/me/messages/${subscriber.id}/sessions`, tokenA);
    assert.equal(sessions.response.status, 200, JSON.stringify(sessions.data));
    assert.deepEqual(sessions.data.items.map((item: { id: string }) => item.id), [sessionA1, sessionA2, sessionAOld]);

    const history = await call(`/creator/me/messages/${subscriber.id}/${sessionA1}`, tokenA);
    assert.equal(history.response.status, 200, JSON.stringify(history.data));
    assert.deepEqual(history.data.items.map((item: { id: string }) => item.id), ['synthetic-recent-user', 'synthetic-recent-assistant', oldMessageId]);
    assert.equal(JSON.stringify(history.data).includes(oldMessageId), true);
    assert.equal(history.data.nextCursor, null);

    const foreignSession = await call(`/creator/me/messages/${subscriber.id}/${sessionAForeign}`, tokenA);
    assert.equal(foreignSession.response.status, 404);
    const otherOwner = await call(`/creator/me/messages/${subscriber.id}/${sessionA1}`, tokenB);
    assert.equal(otherOwner.response.status, 404);
    assert.equal(await prisma.erosAssistantMessageState.count({ where: { userId: subscriber.id, creatorId: creatorA.id } }), messageStateCountBefore);
    assert.ok(erosCalls.length > 0);
    assert.ok(erosCalls.every((item) => item.method === 'GET'));
    assert.ok(erosCalls.every((item) => item.path.includes('/sessions') || item.path.includes('/history')));
    assert.equal(erosCalls.some((item) => item.path.includes('/memory') || item.path.includes('/message/stream') || item.path === '/comp/chat/start'), false);

    await prisma.erosRelationshipMapping.create({ data: { userId: newSubscriber.id, creatorId: creatorA.id, instanceId: instanceNew } });
    const allowlistedIds = [ownerA.id, subscriber.id, newSubscriber.id];
    await prisma.erosRelationshipMapping.create({ data: { userId: onboardingUser.id, creatorId: creatorA.id, instanceId: randomUUID() } });
    await prisma.gpointChatConsent.deleteMany({ where: { userId: ownerA.id, sourceTenantId: policyTenantId } });
    await prisma.gpointAiDisclosureReceipt.deleteMany({ where: { userId: ownerA.id, sourceTenantId: policyTenantId } });
    const consentCountBeforeTestMode = await prisma.gpointChatConsent.count({ where: { userId: { in: allowlistedIds }, sourceTenantId: policyTenantId } });
    const receiptCountBeforeTestMode = await prisma.gpointAiDisclosureReceipt.count({ where: { userId: { in: allowlistedIds }, sourceTenantId: policyTenantId } });
    process.env.GPOINT_CREATOR_MESSAGES_TEST_MODE = 'true';
    process.env.GPOINT_CREATOR_MESSAGES_TEST_USER_IDS = allowlistedIds.join(',');
    delete process.env.GPOINT_CREATOR_MESSAGES_ENABLED;
    delete process.env.GPOINT_CREATOR_MESSAGES_POLICY_VERSION;
    delete process.env.GPOINT_TERMS_URL;
    delete process.env.GPOINT_PRIVACY_URL;
    const callsBeforeTestMode = erosCalls.length;

    const noPolicyInbox = await call('/creator/me/messages', tokenA);
    assert.equal(noPolicyInbox.response.status, 200, JSON.stringify(noPolicyInbox.data));
    assert.equal(noPolicyInbox.data.items.length, 2);
    const outsideIdentity = erosIdentityFor({ userId: onboardingUser.id, creatorId: creatorA.id }).userId;
    assert.equal(erosCalls.slice(callsBeforeTestMode).some((item) => item.path.includes(outsideIdentity)), false, 'outside subscriber is not queried in EROS');
    assert.equal(noPolicyInbox.data.items.find((item: { subscriberId: string }) => item.subscriberId === subscriber.id)?.sessionCount, 3);
    assert.equal(noPolicyInbox.data.items.find((item: { subscriberId: string }) => item.subscriberId === newSubscriber.id)?.lastMessagePreview, 'Synthetic new conversation');

    const noPolicySessions = await call(`/creator/me/messages/${subscriber.id}/sessions`, tokenA);
    assert.equal(noPolicySessions.response.status, 200, JSON.stringify(noPolicySessions.data));
    assert.deepEqual(noPolicySessions.data.items.map((item: { id: string }) => item.id), [sessionA1, sessionA2, sessionAOld]);
    const noPolicyHistory = await call(`/creator/me/messages/${subscriber.id}/${sessionA1}`, tokenA);
    assert.equal(noPolicyHistory.response.status, 200, JSON.stringify(noPolicyHistory.data));
    assert.equal(noPolicyHistory.data.items.at(-1)?.id, oldMessageId, 'test mode includes history before the ordinary policy date');

    const beforeOutside = erosCalls.length;
    const outsideSessions = await call(`/creator/me/messages/${onboardingUser.id}/sessions`, tokenA);
    assert.equal(outsideSessions.response.status, 404);
    const outsideHistory = await call(`/creator/me/messages/${onboardingUser.id}/${sessionA1}`, tokenA);
    assert.equal(outsideHistory.response.status, 404);
    assert.equal(erosCalls.length, beforeOutside);
    assert.ok(noPolicyInbox.data.items.every((item: { subscriberId: string }) => allowlistedIds.includes(item.subscriberId)));
    const nonTestUser = await call('/creator/me/messages', createSession(ownerB.id));
    assert.equal(nonTestUser.response.status, 404);
    assert.equal(nonTestUser.data.code, 'CREATOR_MESSAGES_NOT_AVAILABLE');
    const nonTestOwner = await call('/creator/me/messages', onboardingToken);
    assert.equal(nonTestOwner.response.status, 404);
    assert.equal(nonTestOwner.data.code, 'CREATOR_MESSAGES_NOT_AVAILABLE');
    const crossCreator = await call(`/creator/me/messages/${subscriber.id}/${sessionAForeign}`, tokenA);
    assert.equal(crossCreator.response.status, 404);
    const crossOwner = await call(`/creator/me/messages/${subscriber.id}/${sessionA1}`, tokenB);
    assert.equal(crossOwner.response.status, 404);

    process.env.GPOINT_CREATOR_MESSAGES_TEST_MODE = 'false';
    const disabledTestMode = await call('/creator/me/messages', tokenA);
    assert.equal(disabledTestMode.response.status, 404);
    assert.equal(disabledTestMode.data.code, 'CREATOR_MESSAGES_NOT_AVAILABLE');

    process.env.GPOINT_CREATOR_MESSAGES_TEST_MODE = 'true';
    await prisma.gpointAgeAssurance.deleteMany({ where: { userId: ownerA.id, sourceTenantId: policyTenantId } });
    const unverifiedTestUser = await call('/creator/me/messages', tokenA);
    assert.equal(unverifiedTestUser.response.status, 403);
    assert.equal(unverifiedTestUser.data.code, 'AGE_ASSURANCE_REQUIRED');
    assert.equal(await prisma.gpointChatConsent.count({ where: { userId: { in: allowlistedIds }, sourceTenantId: policyTenantId } }), consentCountBeforeTestMode);
    assert.equal(await prisma.gpointAiDisclosureReceipt.count({ where: { userId: { in: allowlistedIds }, sourceTenantId: policyTenantId } }), receiptCountBeforeTestMode);
    const testModeCalls = erosCalls.slice(callsBeforeTestMode);
    assert.ok(testModeCalls.every((item) => item.method === 'GET'));
    assert.ok(testModeCalls.every((item) => item.path.includes('/sessions') || item.path.includes('/history')));
    assert.equal(testModeCalls.some((item) => item.path.includes('/memory') || item.path.includes('/message/stream') || item.path === '/comp/chat/start'), false);
  } finally {
    globalThis.fetch = previousFetch;
    for (const [name, value] of previousEnv) value === undefined ? delete process.env[name] : process.env[name] = value;
    await prisma.gpointAiDisclosureReceipt.deleteMany({ where: { userId: { in: [ownerA.id, ownerB.id, onboardingUser.id] }, policyProfileId } });
    await prisma.gpointChatConsent.deleteMany({ where: { userId: { in: [ownerA.id, ownerB.id, onboardingUser.id] }, sourceTenantId: policyTenantId } });
    await prisma.gpointAgeAssurance.deleteMany({ where: { userId: { in: [ownerA.id, ownerB.id, onboardingUser.id] }, sourceTenantId: policyTenantId } });
    await prisma.gpointChatPolicyProfile.deleteMany({ where: { id: policyProfileId } });
    await prisma.erosRelationshipMapping.deleteMany({ where: { userId: { in: [subscriber.id, newSubscriber.id, onboardingUser.id] }, creatorId: { in: [creatorA.id, creatorB.id] } } });
    await prisma.creatorOwner.deleteMany({ where: { userId: { in: [ownerA.id, ownerB.id, onboardingUser.id] }, creatorId: { in: [creatorA.id, creatorB.id] } } });
    await prisma.creatorProfile.deleteMany({ where: { creatorId: { in: [creatorA.id, creatorB.id] } } });
    await prisma.creator.deleteMany({ where: { id: { in: [creatorA.id, creatorB.id] } } });
    await prisma.user.deleteMany({ where: { id: { in: [ownerA.id, ownerB.id, subscriber.id, onboardingUser.id, newSubscriber.id] } } });
  }
});

test('Telegram channel connection challenge is short-lived, single-use and cross-user safe', async () => {
  const previousFetch = globalThis.fetch;
  process.env.TELEGRAM_BOT_TOKEN = 'test-token'; process.env.TELEGRAM_WEBHOOK_SECRET = 'test-webhook-secret';
  process.env.GPOINT_CREATOR_AGREEMENT_URL = 'https://gpoint.example/creator-agreement'; process.env.GPOINT_CREATOR_AGREEMENT_VERSION = 'test-v1';
  let preparedRequestBody: any;
  let selectedChatId = 123;
  let botCanPublish = true;
  let failNextChatLookup = false;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith('https://api.telegram.org/')) return previousFetch(input, init);
    const method = url.split('/').pop();
    if (method === 'savePreparedKeyboardButton') { preparedRequestBody = JSON.parse(String(init?.body)); return new Response(JSON.stringify({ ok: true, result: { id: 'prepared-native-1' } }), { status: 200 }); }
    if (method === 'leaveChat') return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
    if (method === 'sendMessage') return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
    if (method === 'getMe') return new Response(JSON.stringify({ ok: true, result: { id: 999 } }), { status: 200 });
    if (method === 'getChat' && failNextChatLookup) { failNextChatLookup = false; return new Response(JSON.stringify({ ok: false, description: 'temporary Telegram error' }), { status: 503 }); }
    if (method === 'getChat') return new Response(JSON.stringify({ ok: true, result: { id: selectedChatId, type: 'channel', title: 'Test Channel' } }), { status: 200 });
    if (method === 'getChatMember') return new Response(JSON.stringify({ ok: true, result: { status: 'administrator', can_manage_chat: true, can_promote_members: true, can_post_messages: String(JSON.parse(String(init?.body)).user_id) !== '999' || botCanPublish } }), { status: 200 });
    return new Response(JSON.stringify({ ok: false, description: 'unexpected mock method' }), { status: 400 });
  };
  const created: string[] = [];
  try {
    selectedChatId = -1001234567890;
    const prepared = await call('/creator/channel/selection/prepare', creatorToken, 'POST', { accepted: true, agreementVersion: 'test-v1', importConsentVersion: 'channel-rights-v4' });
    assert.equal(prepared.response.status, 201); assert.equal(prepared.data.requestId, 'prepared-native-1');
    assert.equal(typeof preparedRequestBody.user_id, 'number');
    const requestChat = preparedRequestBody.button.request_chat;
    assert.equal(requestChat.chat_is_channel, true);
    assert.equal(requestChat.user_administrator_rights.can_manage_chat, true);
    assert.equal(requestChat.user_administrator_rights.can_promote_members, true);
    assert.equal(requestChat.bot_administrator_rights.can_post_messages, true);
    assert.equal(requestChat.bot_is_member, undefined);
    const sendShared = (sender: string, requestId: number) => fetch(`${base}/internal/telegram/chat-shared`, { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'test-webhook-secret' },
      body: JSON.stringify({ from: { id: sender }, chat_shared: { request_id: requestId, chat_id: selectedChatId } }) });
    const nativeChallenge = await prisma.telegramConnectionChallenge.findUniqueOrThrow({ where: { id: prepared.data.challengeId } });
    const nativeActor = (await prisma.user.findUniqueOrThrow({ where: { id: nativeChallenge.userId } })).telegramUserId.toString();
    assert.equal((await sendShared('999999999', nativeChallenge.requestId)).status, 401);
    assert.equal((await call('/creator/channel/selection/pending', otherToken)).data.challengeId, null);
    failNextChatLookup = true;
    const shared = await sendShared(nativeActor, nativeChallenge.requestId);
    assert.equal((await shared.json() as { status: string }).status, 'VERIFYING');
    assert.equal((await call('/creator/channel/selection/pending', creatorToken)).data.challengeId, nativeChallenge.id);
    assert.equal((await call(`/creator/channel/selection/${nativeChallenge.id}`, otherToken)).response.status, 401);
    assert.equal((await call(`/creator/channel/selection/${nativeChallenge.id}`, creatorToken)).data.status, 'CONNECTED');
    assert.equal((await sendShared(nativeActor, nativeChallenge.requestId)).status, 201);
    assert.equal((await call('/creator/channel/selection/pending', creatorToken)).data.challengeId, nativeChallenge.id);
    assert.equal((await call('/creator/channel/selection/acknowledge', otherToken, 'POST', { challengeId: nativeChallenge.id })).response.status, 401);
    assert.equal((await call('/creator/channel/selection/acknowledge', creatorToken, 'POST', { challengeId: nativeChallenge.id })).data.status, 'ACKNOWLEDGED');
    assert.equal((await call('/creator/channel/selection/pending', creatorToken)).data.challengeId, null);
    assert.equal((await call('/creator/me', creatorToken)).data.creatorRegistered, true);
    created.push(prepared.data.challengeId); const preparedChallenge = await prisma.telegramConnectionChallenge.findUnique({ where: { id: prepared.data.challengeId } });
    assert.equal(preparedChallenge?.preparedButtonId, 'prepared-native-1');
    await call('/creator/me/telegram-channel', creatorToken, 'DELETE');
    selectedChatId = 123;
    delete process.env.GPOINT_CREATOR_AGREEMENT_URL; delete process.env.GPOINT_CREATOR_AGREEMENT_VERSION;
    const unpublished = await call('/creator/channel/start', creatorToken, 'POST', {});
    assert.equal(unpublished.response.status, 201); created.push(unpublished.data.challengeId);
    const ownerUserId = (await prisma.creatorOwner.findFirstOrThrow({ where: { creatorId } })).userId;
    const acceptedBefore = await prisma.creatorAgreementAcceptance.count({ where: { userId: ownerUserId } });
    process.env.GPOINT_CREATOR_AGREEMENT_URL = 'https://gpoint.example/creator-agreement'; process.env.GPOINT_CREATOR_AGREEMENT_VERSION = 'test-v1';
    const optionalAgreement = await call('/creator/channel/start', creatorToken, 'POST', {});
    assert.equal(optionalAgreement.response.status, 201);
    assert.equal(await prisma.creatorAgreementAcceptance.count({ where: { userId: ownerUserId } }), acceptedBefore);
    created.push(optionalAgreement.data.challengeId);
    const startChannel = await call('/creator/channel/start', creatorToken, 'POST', { accepted: true, agreementVersion: 'test-v1' });
    assert.equal(startChannel.response.status, 201); assert.equal(startChannel.data.status, 'WAITING_FOR_CHANNEL'); created.push(startChannel.data.challengeId);
    const wrongActorStart = await fetch(`${base}/internal/telegram/my-chat-member`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'test-webhook-secret' }, body: JSON.stringify({ updateId: 9001, from: { id: 'wrong-user' }, chat: { id: 123, type: 'channel' }, new_chat_member: { status: 'administrator', can_post_messages: true } }) });
    assert.equal(wrongActorStart.status, 401);
    const actor = (await prisma.user.findUniqueOrThrow({ where: { id: (await prisma.creatorOwner.findFirstOrThrow({ where: { creatorId }, select: { userId: true } })).userId }, select: { telegramUserId: true } })).telegramUserId.toString();
    const installed = await fetch(`${base}/internal/telegram/my-chat-member`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'test-webhook-secret' }, body: JSON.stringify({ updateId: 9002, from: { id: actor }, chat: { id: 123, type: 'channel', title: 'Test Channel' }, new_chat_member: { status: 'administrator', can_post_messages: true } }) });
    assert.equal(installed.status, 201); assert.equal((await installed.json() as { status?: string }).status, 'CONNECTED');
    const connectedProfile = await prisma.creatorProfile.findUnique({ where: { creatorId } });
    assert.equal(connectedProfile?.status, 'APPROVED');
    const owner = await prisma.creatorOwner.findFirstOrThrow({ where: { creatorId } });
    const originalChannel = await prisma.telegramChannel.findUniqueOrThrow({ where: { creatorId } });
    const imported = await prisma.post.create({ data: { creatorId, telegramChannelId: originalChannel.id, telegramSourceChatId: '123', telegramMessageId: 7, source: 'TELEGRAM_CHANNEL', type: 'TEXT', caption: 'preserved' } });
    const disconnected = await call('/creator/me/telegram-channel', creatorToken, 'DELETE');
    assert.equal(disconnected.data.status, 'DISCONNECTED'); assert.equal(disconnected.data.disconnectPending, false);
    assert.equal((await call('/creator/me', creatorToken)).data.creatorRegistered, true);
    assert.equal((await call('/creator/me/telegram-channel', creatorToken, 'DELETE')).data.disconnectPending, false);
    assert.equal((await prisma.post.findUniqueOrThrow({ where: { id: imported.id } })).caption, 'preserved');
    const reconnect = await call('/creator/channel/start', creatorToken, 'POST', { accepted: true, agreementVersion: 'test-v1' });
    assert.equal(reconnect.response.status, 201); created.push(reconnect.data.challengeId);
    failNextChatLookup = true;
    const reinstalled = await fetch(`${base}/internal/telegram/my-chat-member`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'test-webhook-secret' }, body: JSON.stringify({ updateId: 9003, from: { id: actor }, chat: { id: 123, type: 'channel', title: 'Test Channel' }, new_chat_member: { status: 'administrator', can_post_messages: true } }) });
    assert.equal((await reinstalled.json() as { status: string }).status, 'VERIFYING');
    assert.equal((await prisma.telegramConnectionChallenge.findUniqueOrThrow({ where: { id: reconnect.data.challengeId } })).telegramChatId, '123');
    assert.equal((await call(`/creator/channel/start/${reconnect.data.challengeId}`, creatorToken)).data.status, 'CONNECTED');
    assert.equal((await prisma.creatorOwner.findUniqueOrThrow({ where: { id: owner.id } })).creatorId, creatorId);
    assert.equal((await prisma.telegramChannel.findUniqueOrThrow({ where: { creatorId } })).id, originalChannel.id);
    assert.equal((await prisma.creatorChannelInstallAttempt.findUniqueOrThrow({ where: { id: reconnect.data.challengeId } })).state, 'CONNECTED');
    // A second disconnect followed by an already installed bot must recover without a new my_chat_member event.
    await call('/creator/me/telegram-channel', creatorToken, 'DELETE');
    const recovery = await call('/creator/channel/start', creatorToken, 'POST', { accepted: true, agreementVersion: 'test-v1', recoverPrevious: true });
    assert.equal(recovery.response.status, 201); assert.equal(recovery.data.status, 'VERIFYING'); created.push(recovery.data.challengeId);
    botCanPublish = false;
    assert.equal((await call(`/creator/channel/start/${recovery.data.challengeId}`, creatorToken)).data.status, 'VERIFYING');
    assert.equal((await prisma.telegramChannel.findUniqueOrThrow({ where: { creatorId } })).status, 'DISCONNECTED');
    botCanPublish = true;
    assert.equal((await call(`/creator/channel/start/${recovery.data.challengeId}`, creatorToken)).data.status, 'CONNECTED');
    assert.equal((await prisma.creatorChannelInstallAttempt.findUniqueOrThrow({ where: { id: recovery.data.challengeId } })).state, 'CONNECTED');
    assert.equal((await prisma.telegramChannel.findUniqueOrThrow({ where: { creatorId } })).id, originalChannel.id);
    await prisma.telegramChannel.update({ where: { id: originalChannel.id }, data: { publicationMode: 'MINI_APP_ONLY', importPaused: true } });
    await call('/creator/me/telegram-channel', creatorToken, 'DELETE');
    const another = await call('/creator/channel/start', creatorToken, 'POST', { accepted: true, agreementVersion: 'test-v1' });
    created.push(another.data.challengeId); selectedChatId = 456;
    const duplicate = await fetch(`${base}/internal/telegram/my-chat-member`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'test-webhook-secret' }, body: JSON.stringify({ updateId: 9003, from: { id: actor }, chat: { id: 123, type: 'channel' }, new_chat_member: { status: 'administrator', can_post_messages: true } }) });
    assert.equal((await duplicate.json() as { status: string }).status, 'UNCLAIMED');
    assert.equal((await prisma.telegramConnectionChallenge.findUniqueOrThrow({ where: { id: another.data.challengeId } })).telegramChatId, null);
    const switched = await fetch(`${base}/internal/telegram/my-chat-member`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'test-webhook-secret' }, body: JSON.stringify({ updateId: 9004, from: { id: actor }, chat: { id: 456, type: 'channel', title: 'Other channel' }, new_chat_member: { status: 'administrator', can_post_messages: true } }) });
    assert.equal((await switched.json() as { status: string }).status, 'CONNECTED');
    const nextChannel = await prisma.telegramChannel.findUniqueOrThrow({ where: { creatorId } });
    assert.equal(nextChannel.telegramChatId, '456'); assert.equal(nextChannel.publicationMode, 'MINI_APP_ONLY'); assert.equal(nextChannel.importPaused, true);
    await prisma.telegramChannel.update({ where: { id: nextChannel.id }, data: { importPaused: false } });
    const { TelegramIngestionService } = await import('../src/telegram-ingestion.js');
    const importedNew = await new TelegramIngestionService().ingest({ channel_post: { chat: { id: 456 }, message_id: 7, text: 'New #gpoint' } });
    assert.equal(importedNew.status, 'IGNORED');
    assert.equal(await prisma.post.count({ where: { telegramChannelId: nextChannel.id, telegramSourceChatId: '456', telegramMessageId: 7 } }), 0);
    assert.equal((await prisma.post.findUniqueOrThrow({ where: { id: imported.id } })).caption, 'preserved');
    await prisma.postTranslation.deleteMany({ where: { post: { telegramChannelId: originalChannel.id } } });
    await prisma.post.deleteMany({ where: { telegramChannelId: originalChannel.id } });
    const autoApprovalEvent = await prisma.productEvent.findFirst({ where: { creatorId, eventType: 'CREATOR_AUTO_APPROVED', entityType: 'TELEGRAM_CHANNEL' } });
    assert.ok(autoApprovalEvent);
    assert.equal((autoApprovalEvent?.metadataJson as { userAdministratorVerified?: boolean })?.userAdministratorVerified, true);
    const started = await call('/creator/channel/connect/start', creatorToken, 'POST');
    assert.equal(started.response.status, 201); assert.ok(started.data.requestId); created.push(started.data.challengeId);
    const wrongUser = await fetch(`${base}/internal/telegram/chat-shared`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'test-webhook-secret' }, body: JSON.stringify({ from: { id: 'wrong-user' }, chat_shared: { request_id: started.data.requestId, chat_id: 123 } }) });
    assert.equal(wrongUser.status, 401);
    const expired = await prisma.telegramConnectionChallenge.create({ data: { requestId: Number(started.data.requestId) + 1, userId: (await prisma.creatorOwner.findFirstOrThrow({ where: { creatorId }, select: { userId: true } })).userId, expiresAt: new Date(Date.now() - 1) } });
    const expiredResponse = await fetch(`${base}/internal/telegram/chat-shared`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'test-webhook-secret' }, body: JSON.stringify({ from: { id: (await prisma.user.findFirstOrThrow({ where: { id: (await prisma.creatorOwner.findFirstOrThrow({ where: { creatorId }, select: { userId: true } })).userId }, select: { telegramUserId: true } })).telegramUserId.toString() }, chat_shared: { request_id: expired.requestId, chat_id: 123 } }) });
    assert.equal(expiredResponse.status, 401);
    await prisma.telegramConnectionChallenge.update({ where: { id: started.data.challengeId }, data: { usedAt: new Date() } });
    const replay = await fetch(`${base}/internal/telegram/chat-shared`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'test-webhook-secret' }, body: JSON.stringify({ from: { id: (await prisma.user.findFirstOrThrow({ where: { id: (await prisma.creatorOwner.findFirstOrThrow({ where: { creatorId }, select: { userId: true } })).userId }, select: { telegramUserId: true } })).telegramUserId.toString() }, chat_shared: { request_id: started.data.requestId, chat_id: 123 } }) });
    assert.equal(replay.status, 401);
  } finally {
    if (created.length) await prisma.telegramConnectionChallenge.deleteMany({ where: { id: { in: created } } });
    const owners = await prisma.creatorOwner.findMany({ where: { creatorId: { in: [creatorId, otherId] } }, select: { userId: true } });
    await prisma.telegramConnectionChallenge.deleteMany({ where: { userId: { in: owners.map(x => x.userId) } } });
    await prisma.telegramChannelInstallEvidence.deleteMany({ where: { attempt: { gpointUserId: { in: owners.map(x => x.userId) } } } });
    await prisma.creatorChannelInstallAttempt.deleteMany({ where: { gpointUserId: { in: owners.map(x => x.userId) } } });
    await prisma.telegramChannel.deleteMany({ where: { creatorId: { in: [creatorId, otherId] } } });
    await prisma.productEvent.deleteMany({ where: { creatorId: { in: [creatorId, otherId] } } });
    globalThis.fetch = previousFetch; delete process.env.TELEGRAM_BOT_TOKEN; delete process.env.TELEGRAM_WEBHOOK_SECRET; delete process.env.GPOINT_CREATOR_AGREEMENT_URL; delete process.env.GPOINT_CREATOR_AGREEMENT_VERSION;
  }
});

test('new creator completes a native selection after the WebView closes', async () => {
  const user = await prisma.user.create({ data: { telegramUserId: BigInt(Date.now()) * 1_000n + 701n } });
  const stranger = await prisma.user.create({ data: { telegramUserId: BigInt(Date.now()) * 1_000n + 702n } });
  const token = createSession(user.id);
  const otherToken = createSession(stranger.id);
  const previousFetch = globalThis.fetch;
  const previousToken = process.env.TELEGRAM_BOT_TOKEN;
  const previousSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const previousAgreement = process.env.GPOINT_CREATOR_AGREEMENT_URL;
  const previousVersion = process.env.GPOINT_CREATOR_AGREEMENT_VERSION;
  process.env.TELEGRAM_BOT_TOKEN = 'local-test-token';
  process.env.TELEGRAM_WEBHOOK_SECRET = 'local-test-secret';
  delete process.env.GPOINT_CREATOR_AGREEMENT_URL;
  delete process.env.GPOINT_CREATOR_AGREEMENT_VERSION;
  let botCanPublish = false;
  let userCanPromote = true;
  const chatId = '-1009876543210';
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith('https://api.telegram.org/')) return previousFetch(input, init);
    const method = url.split('/').pop();
    const body = JSON.parse(String(init?.body));
    const result = method === 'savePreparedKeyboardButton' ? { id: 'native-test-button' }
      : method === 'getChat' ? { id: chatId, type: 'channel', title: 'Native test channel' }
      : method === 'getMe' ? { id: 999 }
      : method === 'getChatMember' ? String(body.user_id) === '999'
        ? { status: 'administrator', can_post_messages: botCanPublish }
        : { status: 'administrator', can_post_messages: true, can_promote_members: userCanPromote }
      : null;
    return Response.json({ ok: result !== null, result }, { status: result === null ? 400 : 200 });
  };
  try {
    assert.equal((await call('/creator/channel/selection/prepare', token, 'POST', {})).response.status, 400);
    const abandoned = await call('/creator/channel/selection/prepare', token, 'POST', { importConsentVersion: 'channel-rights-v4' });
    assert.equal((await call('/creator/channel/selection/cancel', otherToken, 'POST', { challengeId: abandoned.data.challengeId })).response.status, 401);
    assert.equal((await call('/creator/channel/selection/cancel', token, 'POST', { challengeId: abandoned.data.challengeId })).data.status, 'CANCELLED');
    assert.equal((await call(`/creator/channel/selection/${abandoned.data.challengeId}`, token)).data.reason, 'SELECTION_EXPIRED');
    const abandonedChallenge = await prisma.telegramConnectionChallenge.findUniqueOrThrow({ where: { id: abandoned.data.challengeId } });
    const lateDelivery = await fetch(`${base}/internal/telegram/chat-shared`, { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'local-test-secret' },
      body: JSON.stringify({ from: { id: user.telegramUserId.toString() }, chat_shared: { request_id: abandonedChallenge.requestId, chat_id: chatId } }) });
    assert.equal(lateDelivery.status, 401);
    const prepared = await call('/creator/channel/selection/prepare', token, 'POST', { importConsentVersion: 'channel-rights-v4' });
    assert.equal(prepared.response.status, 201);
    const challenge = await prisma.telegramConnectionChallenge.findUniqueOrThrow({ where: { id: prepared.data.challengeId } });
    const deliver = (actor: string) => fetch(`${base}/internal/telegram/chat-shared`, { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'local-test-secret' },
      body: JSON.stringify({ from: { id: actor }, chat_shared: { request_id: challenge.requestId, chat_id: chatId } }) });
    assert.equal((await deliver(stranger.telegramUserId.toString())).status, 401);
    assert.equal((await (await deliver(user.telegramUserId.toString())).json() as { status: string }).status, 'VERIFYING');
    assert.equal((await call('/creator/channel/selection/cancel', token, 'POST', { challengeId: challenge.id })).data.status, 'SELECTED');
    assert.equal((await call('/creator/channel/selection/pending', otherToken)).data.challengeId, null);
    assert.equal((await call('/creator/channel/selection/pending', token)).data.challengeId, challenge.id);
    assert.equal((await call(`/creator/channel/selection/${challenge.id}`, token)).data.reason, 'BOT_RIGHTS');
    assert.equal(await prisma.creatorOwner.count({ where: { userId: user.id } }), 0);
    botCanPublish = true;
    userCanPromote = false;
    assert.equal((await call(`/creator/channel/selection/${challenge.id}`, token)).data.reason, 'ACCESS_DENIED');
    userCanPromote = true;
    assert.equal((await call(`/creator/channel/selection/${challenge.id}`, otherToken)).response.status, 401);
    assert.equal((await call(`/creator/channel/selection/${challenge.id}`, token)).data.status, 'CONNECTED');
    assert.equal((await call('/creator/me', token)).data.creatorRegistered, true);
    assert.equal((await call('/creator/channel/selection/pending', token)).data.challengeId, challenge.id);
    assert.equal((await call('/creator/channel/selection/acknowledge', token, 'POST', { challengeId: challenge.id })).data.status, 'ACKNOWLEDGED');
    assert.equal((await call('/creator/channel/selection/pending', token)).data.challengeId, null);
    assert.equal(await prisma.creatorOwner.count({ where: { userId: user.id } }), 1);
    assert.equal(await prisma.creatorOwner.count({ where: { userId: stranger.id } }), 0);
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of Object.entries({ TELEGRAM_BOT_TOKEN: previousToken, TELEGRAM_WEBHOOK_SECRET: previousSecret,
      GPOINT_CREATOR_AGREEMENT_URL: previousAgreement, GPOINT_CREATOR_AGREEMENT_VERSION: previousVersion })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    const owners = await prisma.creatorOwner.findMany({ where: { userId: user.id }, select: { creatorId: true } });
    const ids = owners.map(owner => owner.creatorId);
    await prisma.productEvent.deleteMany({ where: { userId: { in: [user.id, stranger.id] } } });
    await prisma.telegramConnectionChallenge.deleteMany({ where: { userId: { in: [user.id, stranger.id] } } });
    await prisma.erosGenomeProvisioningJob.deleteMany({ where: { creatorId: { in: ids } } });
    await prisma.telegramChannel.deleteMany({ where: { creatorId: { in: ids } } });
    await prisma.creatorProfile.deleteMany({ where: { creatorId: { in: ids } } });
    await prisma.creatorOwner.deleteMany({ where: { userId: user.id } });
    await prisma.creator.deleteMany({ where: { id: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: [user.id, stranger.id] } } });
  }
});

test('first channel installation survives closing the app and retries verification safely', async () => {
  const user = await prisma.user.create({ data: { telegramUserId: BigInt(Date.now()) + 50001n } });
  const stranger = await prisma.user.create({ data: { telegramUserId: BigInt(Date.now()) + 50002n } });
  const token = createSession(user.id);
  const otherToken = createSession(stranger.id);
  const previousFetch = globalThis.fetch;
  const previousToken = process.env.TELEGRAM_BOT_TOKEN;
  const previousSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  process.env.TELEGRAM_BOT_TOKEN = 'local-test-token';
  process.env.TELEGRAM_WEBHOOK_SECRET = 'local-test-secret';
  let available = false;
  let botCanPublish = true;
  let strangerAdmin = false;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith('https://api.telegram.org/')) return previousFetch(input, init);
    const method = url.split('/').pop();
    const body = JSON.parse(String(init?.body));
    if (method === 'getChat' && !available) return Response.json({ ok: false, description: 'Forbidden: bot is not a member' }, { status: 403 });
    const result = method === 'getChat' ? { id: -1001234567890, type: 'channel', title: 'Local test channel' }
      : method === 'getMe' ? { id: 999 }
      : method === 'getChatMember' ? String(body.user_id) === '999'
        ? { status: 'administrator', can_post_messages: botCanPublish }
        : { status: String(body.user_id) === user.telegramUserId.toString() || strangerAdmin ? 'creator' : 'member' }
      : method === 'sendMessage' ? { message_id: 1 } : null;
    return Response.json({ ok: result !== null, result }, { status: result === null ? 400 : 200 });
  };
  try {
    const started = await call('/creator/channel/start', token, 'POST', { importConsentVersion: 'channel-rights-v4' });
    assert.equal(started.data.status, 'WAITING_FOR_CHANNEL');
    assert.equal((await call('/creator/channel/pending', token)).data.status, 'WAITING_FOR_CHANNEL');
    const cancelled = await call('/creator/channel/start', otherToken, 'POST', {});
    await prisma.telegramConnectionChallenge.update({ where: { id: cancelled.data.challengeId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await call('/creator/channel/pending', otherToken)).data.status, 'NONE');
    assert.equal((await call('/creator/channel/start', otherToken, 'POST', { resumeAttemptId: cancelled.data.challengeId })).response.status, 400);
    const restarted = await call('/creator/channel/start', otherToken, 'POST', {});
    const delayed = await fetch(`${base}/internal/telegram/my-chat-member`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'local-test-secret' }, body: JSON.stringify({
      updateId: 98765002, date: Math.floor(Date.now() / 1000) - 60, from: { id: stranger.telegramUserId.toString() }, chat: { id: -1001234567891, type: 'channel' }, new_chat_member: { status: 'administrator', can_post_messages: true },
    }) });
    assert.equal((await delayed.json() as { status: string }).status, 'UNCLAIMED');
    assert.equal((await call(`/creator/channel/start/${restarted.data.challengeId}`, otherToken)).data.status, 'WAITING_FOR_CHANNEL');
    const update = { updateId: 98765001, from: { id: user.telegramUserId.toString() }, chat: { id: -1001234567890, type: 'channel' }, new_chat_member: { status: 'administrator', can_post_messages: false } };
    const deliver = () => fetch(`${base}/internal/telegram/my-chat-member`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'local-test-secret' }, body: JSON.stringify(update) });
    assert.equal((await (await deliver()).json() as { status: string }).status, 'VERIFYING');
    const pending = await call('/creator/channel/pending', token);
    assert.equal(pending.response.status, 200);
    assert.equal(pending.data.status, 'VERIFYING');
    assert.equal(pending.data.challengeId, started.data.challengeId);
    const otherPending = await call('/creator/channel/pending', otherToken);
    assert.equal(otherPending.data.status, 'WAITING_FOR_CHANNEL');
    assert.equal(otherPending.data.challengeId, restarted.data.challengeId);
    assert.equal((await call(`/creator/channel/start/${started.data.challengeId}`, otherToken)).response.status, 401);
    assert.equal((await call('/creator/channel/start', otherToken, 'POST', { resumeAttemptId: started.data.challengeId })).response.status, 400);
    assert.equal((await call('/creator/me', token)).data.creatorRegistered, undefined);
    await prisma.telegramConnectionChallenge.update({ where: { id: started.data.challengeId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const recoverable = await call('/creator/channel/pending', token);
    assert.equal(recoverable.data.status, 'RECOVERABLE');
    assert.equal(recoverable.data.canAutoResume, true);
    assert.equal((await call('/creator/channel/pending', otherToken)).data.canAutoResume, undefined);
    const consent = await prisma.productEvent.findFirstOrThrow({ where: { userId: user.id, eventType: 'SMART_IMPORT_CONSENT_REQUEST', entityId: started.data.challengeId } });
    await prisma.productEvent.update({ where: { id: consent.id }, data: { metadataJson: {} } });
    assert.equal((await call('/creator/channel/pending', token)).data.canAutoResume, false);
    assert.equal((await call('/creator/channel/start', token, 'POST', { resumeAttemptId: started.data.challengeId, autoResume: true })).response.status, 400);
    await prisma.productEvent.update({ where: { id: consent.id }, data: { metadataJson: consent.metadataJson! } });
    available = true;
    botCanPublish = false;
    const resumed = await call('/creator/channel/start', token, 'POST', { resumeAttemptId: started.data.challengeId, autoResume: true });
    assert.equal(await prisma.productEvent.count({ where: { userId: user.id, eventType: 'SMART_IMPORT_CONSENT_REQUEST', entityId: started.data.challengeId } }), 1);
    assert.equal(resumed.data.status, 'VERIFYING');
    const waitingForRights = await call(`/creator/channel/start/${resumed.data.challengeId}`, token);
    assert.equal(waitingForRights.data.status, 'VERIFYING');
    assert.equal(waitingForRights.data.reason, 'BOT_RIGHTS');
    assert.equal(await prisma.creatorOwner.count({ where: { userId: user.id } }), 0);
    botCanPublish = true;
    assert.equal((await call(`/creator/channel/start/${resumed.data.challengeId}`, token)).data.status, 'CONNECTED');
    assert.equal((await call('/creator/me', token)).data.creatorRegistered, true);
    await deliver();
    assert.equal(await prisma.creatorOwner.count({ where: { userId: user.id } }), 1);
    assert.equal((await call('/creator/channel/pending', token)).data.status, 'NONE');
    const foreignSelection = await fetch(`${base}/internal/telegram/my-chat-member`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'local-test-secret' }, body: JSON.stringify({
      ...update, updateId: 98765003, from: { id: stranger.telegramUserId.toString() },
    }) });
    assert.equal(foreignSelection.status, 201);
    const rejected = await call(`/creator/channel/start/${restarted.data.challengeId}`, otherToken);
    assert.equal(rejected.data.status, 'FAILED');
    assert.equal(rejected.data.reason, 'ACCESS_DENIED');
    strangerAdmin = true;
    const alreadyOwned = await call(`/creator/channel/start/${restarted.data.challengeId}`, otherToken);
    assert.equal(alreadyOwned.data.status, 'FAILED');
    assert.equal(alreadyOwned.data.reason, 'CHANNEL_UNAVAILABLE');
    assert.equal(await prisma.creatorOwner.count({ where: { userId: stranger.id } }), 0);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = previousToken;
    if (previousSecret === undefined) delete process.env.TELEGRAM_WEBHOOK_SECRET; else process.env.TELEGRAM_WEBHOOK_SECRET = previousSecret;
    const owners = await prisma.creatorOwner.findMany({ where: { userId: user.id }, select: { creatorId: true } });
    const ids = owners.map(o => o.creatorId);
    await prisma.telegramChannelInstallEvidence.deleteMany({ where: { actorTelegramUserId: user.telegramUserId } });
    await prisma.telegramChannelInstallEvidence.deleteMany({ where: { actorTelegramUserId: stranger.telegramUserId } });
    await prisma.creatorChannelInstallAttempt.deleteMany({ where: { gpointUserId: stranger.id } });
    await prisma.telegramConnectionChallenge.deleteMany({ where: { userId: stranger.id } });
    await prisma.creatorChannelInstallAttempt.deleteMany({ where: { gpointUserId: user.id } });
    await prisma.telegramConnectionChallenge.deleteMany({ where: { userId: user.id } });
    await prisma.productEvent.deleteMany({ where: { userId: user.id } });
    await prisma.erosGenomeProvisioningJob.deleteMany({ where: { creatorId: { in: ids } } });
    await prisma.telegramChannel.deleteMany({ where: { creatorId: { in: ids } } });
    await prisma.creatorProfile.deleteMany({ where: { creatorId: { in: ids } } });
    await prisma.creatorOwner.deleteMany({ where: { userId: user.id } });
    await prisma.creator.deleteMany({ where: { id: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: [user.id, stranger.id] } } });
  }
});

test('age assurance HTTP routes work without published Creator Messages Terms or Privacy', async () => {
  const tenantId = randomUUID();
  const profileId = randomUUID();
  const existingUser = await prisma.user.create({ data: { telegramUserId: BigInt(Date.now()) * 1_000n + 901n, firstName: 'Synthetic Existing Adult' } });
  const newUser = await prisma.user.create({ data: { telegramUserId: BigInt(Date.now()) * 1_000n + 902n, firstName: 'Synthetic New Adult' } });
  const deniedUser = await prisma.user.create({ data: { telegramUserId: BigInt(Date.now()) * 1_000n + 903n, firstName: 'Synthetic Age Denied' } });
  const users = [existingUser, newUser, deniedUser];
  const envNames = ['EROS_ENABLED', 'GPOINT_CHAT_POLICY_TENANT_ID', 'GPOINT_CREATOR_MESSAGES_ENABLED', 'GPOINT_CREATOR_MESSAGES_POLICY_VERSION', 'GPOINT_TERMS_URL', 'GPOINT_PRIVACY_URL', 'GPOINT_CREATOR_MESSAGES_TERMS_URL', 'GPOINT_CREATOR_MESSAGES_PRIVACY_URL'];
  const previousEnv = new Map(envNames.map((name) => [name, process.env[name]]));
  try {
    process.env.EROS_ENABLED = 'true';
    process.env.GPOINT_CHAT_POLICY_TENANT_ID = tenantId;
    process.env.GPOINT_CREATOR_MESSAGES_ENABLED = 'false';
    for (const name of envNames.slice(3)) delete process.env[name];

    await prisma.gpointChatPolicyProfile.create({ data: {
      id: profileId, sourceTenantId: tenantId, version: 1, termsVersion: 'existing-terms-v1',
      privacyVersion: 'existing-privacy-v1', status: 'active', effectiveFrom: new Date('2026-01-01T00:00:00Z'),
      rules: { minimum_age: 18, ai_disclosure_required: true, self_attestation_allowed: true },
    } });
    await prisma.gpointAgeAssurance.create({ data: {
      id: randomUUID(), sourceTenantId: tenantId, userId: existingUser.id, ageBand: 'adult', status: 'verified',
      method: 'document', verifiedAt: new Date(), version: 1,
    } });

    const existingState = await call('/age-assurance/state', createSession(existingUser.id));
    assert.equal(existingState.response.status, 200, JSON.stringify(existingState.data));
    assert.equal(existingState.data.required, false);
    assert.equal(existingState.data.creatorPolicyNotice, null);

    const newToken = createSession(newUser.id);
    const pending = await call('/age-assurance/state', newToken);
    assert.equal(pending.response.status, 200, JSON.stringify(pending.data));
    assert.equal(pending.data.required, true);
    assert.equal(pending.data.creatorPolicyNotice, null);
    const attested = await call('/age-assurance/self-attest', newToken, 'POST', { confirmed18Plus: true });
    assert.equal(attested.response.status, 201, JSON.stringify(attested.data));
    assert.equal(attested.data.required, false);
    assert.equal(attested.data.creatorPolicyNotice, null);
    assert.equal(await prisma.gpointChatConsent.count({ where: { userId: newUser.id } }), 0);
    assert.equal(await prisma.gpointAiDisclosureReceipt.count({ where: { userId: newUser.id } }), 0);

    await prisma.gpointChatPolicyProfile.update({ where: { id: profileId }, data: { rules: { minimum_age: 18, ai_disclosure_required: true, self_attestation_allowed: false } } });
    const denied = await call('/age-assurance/self-attest', createSession(deniedUser.id), 'POST', { confirmed18Plus: true });
    assert.equal(denied.response.status, 403);
    assert.equal(denied.data.code, 'AGE_ASSURANCE_REQUIRED');
  } finally {
    for (const [name, value] of previousEnv) value === undefined ? delete process.env[name] : process.env[name] = value;
    await prisma.gpointAiDisclosureReceipt.deleteMany({ where: { userId: { in: users.map(({ id }) => id) } } });
    await prisma.gpointChatConsent.deleteMany({ where: { userId: { in: users.map(({ id }) => id) } } });
    await prisma.gpointAgeAssurance.deleteMany({ where: { userId: { in: users.map(({ id }) => id) }, sourceTenantId: tenantId } });
    await prisma.gpointChatPolicyProfile.deleteMany({ where: { id: profileId } });
    await prisma.user.deleteMany({ where: { id: { in: users.map(({ id }) => id) } } });
  }
});

test('Telegram Stars test invoice is validated, recorded once, cancelled and refunded with transaction read-back', async () => {
  const owner = await prisma.creatorOwner.findFirstOrThrow({ where: { creatorId }, select: { user: { select: { telegramUserId: true } } } });
  const telegramUserId = owner.user.telegramUserId.toString();
  const ownerId = (await call('/me', creatorToken)).data.id as string;
  const verifiedToken = createVerifiedTelegramTestSession(ownerId);
  const foreignVerifiedToken = createVerifiedTelegramTestSession((await call('/me', otherToken)).data.id as string);
  const envNames = ['GPOINT_TELEGRAM_STARS_TEST_MODE', 'GPOINT_TELEGRAM_STARS_TEST_USER_IDS', 'GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN', 'TELEGRAM_WEBHOOK_SECRET'];
  const previousEnv = new Map(envNames.map(name => [name, process.env[name]]));
  const previousFetch = globalThis.fetch;
  const invoicePayloads: string[] = [];
  let refundRequests = 0;
  process.env.GPOINT_TELEGRAM_STARS_TEST_MODE = 'true';
  process.env.GPOINT_TELEGRAM_STARS_TEST_USER_IDS = telegramUserId;
  process.env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN = 'telegram-test-bot-token';
  process.env.TELEGRAM_WEBHOOK_SECRET = 'telegram-test-webhook-secret';
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname !== 'api.telegram.org') return previousFetch(input, init);
    const method = url.pathname.split('/').pop();
    const body = JSON.parse(String(init?.body ?? '{}'));
    if (method === 'createInvoiceLink') {
      invoicePayloads.push(body.payload);
      return Response.json({ ok: true, result: 'https://t.me/testbot?start=test-invoice' });
    }
    if (method === 'refundStarPayment') {
      assert.equal(String(body.user_id), telegramUserId);
      assert.equal(body.telegram_payment_charge_id, 'charge-test-1');
      refundRequests += 1;
      // Telegram accepted the refund, but the network lost the API response.
      throw new Error('simulated lost refund response');
    }
    if (method === 'getStarTransactions') {
      const transactions = refundRequests > 0 ? [{ id: 'charge-test-1', date: 1_765_200_001, amount: 1, receiver: { type: 'user', transaction_type: 'invoice_payment', user: { id: Number(telegramUserId) } } }] : [];
      return Response.json({ ok: true, result: { transactions } });
    }
    return Response.json({ ok: false }, { status: 400 });
  };
  try {
    assert.equal((await call('/telegram-stars/test-invoice', creatorToken, 'POST')).response.status, 401);
    const invoice = await call('/telegram-stars/test-invoice', verifiedToken, 'POST');
    assert.equal(invoice.response.status, 201, JSON.stringify(invoice.data));
    assert.equal(invoice.data.amountStars, 1);
    assert.equal(invoice.data.currency, 'XTR');
    const order = await prisma.telegramStarsPayment.findUniqueOrThrow({ where: { id: invoice.data.paymentId } });
    assert.equal(order.status, 'PENDING');
    assert.equal(order.payerTelegramUserId.toString(), telegramUserId);
    assert.equal(invoicePayloads.length, 1);
    assert.equal(invoicePayloads[0], order.invoicePayload);

    const precheckout = await fetch(`${base}/telegram-stars/internal/pre-checkout`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'telegram-test-webhook-secret' },
      body: JSON.stringify({ updateId: 91, query: { id: 'query-test-1', telegramUserId, currency: 'XTR', totalAmount: 1, invoicePayload: order.invoicePayload } }),
    });
    assert.equal(precheckout.status, 201);
    assert.deepEqual(await precheckout.json(), { ok: true });
    const repeatedPrecheckout = await fetch(`${base}/telegram-stars/internal/pre-checkout`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'telegram-test-webhook-secret' },
      body: JSON.stringify({ updateId: 911, query: { id: 'query-test-1', telegramUserId, currency: 'XTR', totalAmount: 1, invoicePayload: order.invoicePayload } }),
    });
    assert.deepEqual(await repeatedPrecheckout.json(), { ok: true });
    const reservationAfterCheckout = await prisma.telegramStarsPayment.findUniqueOrThrow({ where: { id: order.id } });
    assert.equal(reservationAfterCheckout.status, 'CHECKOUT_PENDING');
    assert.equal(reservationAfterCheckout.telegramPreCheckoutQueryId, 'query-test-1');
    const invalidPrecheckout = await fetch(`${base}/telegram-stars/internal/pre-checkout`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'telegram-test-webhook-secret' },
      body: JSON.stringify({ updateId: 92, query: { id: 'query-test-2', telegramUserId, currency: 'XTR', totalAmount: 2, invoicePayload: order.invoicePayload } }),
    });
    assert.deepEqual(await invalidPrecheckout.json(), { ok: false });
    const distinctCheckout = await fetch(`${base}/telegram-stars/internal/pre-checkout`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'telegram-test-webhook-secret' },
      body: JSON.stringify({ updateId: 921, query: { id: 'query-distinct', telegramUserId, currency: 'XTR', totalAmount: 1, invoicePayload: order.invoicePayload } }),
    });
    assert.deepEqual(await distinctCheckout.json(), { ok: false });

    const paymentProof = { invoicePayload: order.invoicePayload, currency: 'XTR', totalAmount: 1, telegramPaymentChargeId: 'charge-test-1' };
    const accepted = await fetch(`${base}/telegram-stars/internal/successful-payment`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'telegram-test-webhook-secret' },
      body: JSON.stringify({ updateId: 93, telegramUserId, payment: paymentProof }),
    });
    assert.equal(accepted.status, 201, JSON.stringify(await accepted.clone().json()));
    const duplicate = await fetch(`${base}/telegram-stars/internal/successful-payment`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'telegram-test-webhook-secret' },
      body: JSON.stringify({ updateId: 93, telegramUserId, payment: paymentProof }),
    });
    assert.deepEqual(await duplicate.json(), { status: 'PAID', duplicate: true });
    assert.equal(await prisma.telegramStarsPayment.count({ where: { invoicePayload: order.invoicePayload } }), 1);
    assert.equal((await prisma.telegramStarsPayment.findUniqueOrThrow({ where: { id: order.id } })).status, 'PAID');

    const foreign = await call(`/telegram-stars/test-payment/${order.id}`, foreignVerifiedToken);
    assert.equal(foreign.response.status, 404);
    const concurrentRefunds = await Promise.all([
      call('/telegram-stars/test-refund', verifiedToken, 'POST', { paymentId: order.id }),
      call('/telegram-stars/test-refund', verifiedToken, 'POST', { paymentId: order.id }),
    ]);
    assert.ok(concurrentRefunds.every(refund => refund.response.status === 201), JSON.stringify(concurrentRefunds.map(refund => refund.data)));
    assert.ok(concurrentRefunds.every(refund => ['REFUNDED', 'REFUND_PENDING'].includes(refund.data.status)));
    assert.equal(refundRequests, 1);
    const repeatedRefund = await call('/telegram-stars/test-refund', verifiedToken, 'POST', { paymentId: order.id });
    assert.equal(repeatedRefund.data.status, 'REFUNDED');
    assert.ok(repeatedRefund.data.duplicate === true || repeatedRefund.data.reconciled === true);
    assert.equal(refundRequests, 1);
    const lateDuplicate = await fetch(`${base}/telegram-stars/internal/successful-payment`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'telegram-test-webhook-secret' },
      body: JSON.stringify({ updateId: 94, telegramUserId, payment: paymentProof }),
    });
    assert.deepEqual(await lateDuplicate.json(), { status: 'REFUNDED', duplicate: true });

    const commandInvoice = await fetch(`${base}/telegram-stars/internal/test-invoice`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'telegram-test-webhook-secret' },
      body: JSON.stringify({ telegramUserId }),
    });
    assert.equal(commandInvoice.status, 201);
    const commandOrder = await prisma.telegramStarsPayment.findUniqueOrThrow({ where: { id: (await commandInvoice.json()).paymentId } });
    const recoveredTransaction = { id: 'charge-recovered-1', date: 1_765_200_000, amount: 1, source: { type: 'user', transaction_type: 'invoice_payment', invoice_payload: commandOrder.invoicePayload, user: { id: Number(telegramUserId) } } };
    const recovered = await fetch(`${base}/telegram-stars/internal/reconcile-transaction`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'telegram-test-webhook-secret' },
      body: JSON.stringify({ transaction: recoveredTransaction }),
    });
    assert.deepEqual(await recovered.json(), { matched: true, status: 'PAID', duplicate: false });
    const unmatchedRecovery = await fetch(`${base}/telegram-stars/internal/reconcile-transaction`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'telegram-test-webhook-secret' },
      body: JSON.stringify({ transaction: { ...recoveredTransaction, id: 'foreign-charge', source: { ...recoveredTransaction.source, invoice_payload: 'unknown-payload' } } }),
    });
    assert.deepEqual(await unmatchedRecovery.json(), { matched: false });
    const duplicateRecovery = await fetch(`${base}/telegram-stars/internal/reconcile-transaction`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'telegram-test-webhook-secret' },
      body: JSON.stringify({ transaction: recoveredTransaction }),
    });
    assert.deepEqual(await duplicateRecovery.json(), { matched: true, status: 'PAID', duplicate: true });
    assert.equal((await prisma.telegramStarsPayment.findUniqueOrThrow({ where: { id: commandOrder.id } })).status, 'PAID');
    const status = await call(`/telegram-stars/test-payment/${order.id}`, verifiedToken);
    assert.equal(status.data.status, 'REFUNDED');

    const raceInvoice = await call('/telegram-stars/test-invoice', verifiedToken, 'POST');
    assert.equal(raceInvoice.response.status, 201);
    const raceOrder = await prisma.telegramStarsPayment.findUniqueOrThrow({ where: { id: raceInvoice.data.paymentId } });
    const raceQuery = { id: 'query-race', telegramUserId, currency: 'XTR', totalAmount: 1, invoicePayload: raceOrder.invoicePayload };
    const [raceCheckout, raceCancel] = await Promise.all([
      fetch(`${base}/telegram-stars/internal/pre-checkout`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'telegram-test-webhook-secret' }, body: JSON.stringify({ updateId: 95, query: raceQuery }) }),
      call('/telegram-stars/test-cancel', verifiedToken, 'POST', { paymentId: raceOrder.id }),
    ]);
    const checkoutResult = await raceCheckout.json();
    assert.equal(raceCheckout.status, 201);
    assert.ok(checkoutResult.ok ? raceCancel.response.status === 409 : raceCancel.response.status === 201, JSON.stringify({ checkoutResult, cancelStatus: raceCancel.response.status }));
    const racePayment = { invoicePayload: raceOrder.invoicePayload, currency: 'XTR', totalAmount: 1, telegramPaymentChargeId: 'charge-race' };
    const recordedAfterRace = await fetch(`${base}/telegram-stars/internal/successful-payment`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'telegram-test-webhook-secret' }, body: JSON.stringify({ updateId: 96, telegramUserId, payment: racePayment }) });
    assert.equal((await recordedAfterRace.json()).status, 'PAID');
    const duplicateAfterRace = await fetch(`${base}/telegram-stars/internal/successful-payment`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'telegram-test-webhook-secret' }, body: JSON.stringify({ updateId: 97, telegramUserId, payment: racePayment }) });
    assert.deepEqual(await duplicateAfterRace.json(), { status: 'PAID', duplicate: true });

    const checkoutRaceInvoice = await fetch(`${base}/telegram-stars/internal/test-invoice`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'telegram-test-webhook-secret' },
      body: JSON.stringify({ telegramUserId }),
    });
    assert.equal(checkoutRaceInvoice.status, 201);
    const checkoutRaceId = (await checkoutRaceInvoice.json()).paymentId;
    const checkoutRaceOrder = await prisma.telegramStarsPayment.findUniqueOrThrow({ where: { id: checkoutRaceId } });
    const checkoutRace = await Promise.all(['query-race-a', 'query-race-b'].map(id => fetch(`${base}/telegram-stars/internal/pre-checkout`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': 'telegram-test-webhook-secret' },
      body: JSON.stringify({ updateId: id.endsWith('a') ? 98 : 99, query: { id, telegramUserId, currency: 'XTR', totalAmount: 1, invoicePayload: checkoutRaceOrder.invoicePayload } }),
    })));
    const checkoutRaceResults = await Promise.all(checkoutRace.map(response => response.json()));
    assert.deepEqual(checkoutRaceResults.map(result => result.ok).sort(), [false, true]);
    const checkoutRaceAfter = await prisma.telegramStarsPayment.findUniqueOrThrow({ where: { id: checkoutRaceOrder.id } });
    assert.equal(checkoutRaceAfter.status, 'CHECKOUT_PENDING');
    assert.ok(['query-race-a', 'query-race-b'].includes(checkoutRaceAfter.telegramPreCheckoutQueryId!));

    const cancelledInvoice = await call('/telegram-stars/test-invoice', verifiedToken, 'POST');
    assert.equal(cancelledInvoice.response.status, 201);
    const cancelled = await call('/telegram-stars/test-cancel', verifiedToken, 'POST', { paymentId: cancelledInvoice.data.paymentId });
    assert.equal(cancelled.data.status, 'CANCELLED');
    assert.equal((await prisma.telegramStarsPayment.findUniqueOrThrow({ where: { id: cancelledInvoice.data.paymentId } })).status, 'CANCELLED');
    assert.equal(new Set(invoicePayloads).size, 5);
    await prisma.telegramStarsPayment.deleteMany({ where: { invoicePayload: { in: invoicePayloads } } });
  } finally {
    globalThis.fetch = previousFetch;
    for (const [name, value] of previousEnv) value === undefined ? delete process.env[name] : process.env[name] = value;
    if (invoicePayloads.length) await prisma.telegramStarsPayment.deleteMany({ where: { invoicePayload: { in: invoicePayloads } } });
  }
});

test('Telegram Stars activity is served only for the authenticated account with stable private cursors', async () => {
  const suffix = randomUUID();
  const stamp = BigInt(Date.now()) * 1_000n;
  const owner = await prisma.user.create({ data: { telegramUserId: stamp + 901n, firstName: 'Synthetic Stars Owner' } });
  const other = await prisma.user.create({ data: { telegramUserId: stamp + 902n, firstName: 'Synthetic Stars Other' } });
  const foreignOwner = await prisma.user.create({ data: { telegramUserId: stamp + 903n, firstName: 'Synthetic Foreign Payment Owner' } });
  const token = createSession(owner.id);
  const now = new Date('2026-12-09T12:00:00.000Z');
  const records = [
    { key: 'paid', userId: owner.id, payerTelegramUserId: owner.telegramUserId, expectedAmountStars: 2, currency: 'XTR', status: 'PAID', paidAt: new Date('2026-12-01T10:00:00.000Z'), refundedAt: null, telegramPaymentChargeId: `charge-paid-${suffix}` },
    { key: 'refunded', userId: owner.id, payerTelegramUserId: owner.telegramUserId, expectedAmountStars: 5, currency: 'XTR', status: 'REFUNDED', paidAt: new Date('2026-12-02T10:00:00.000Z'), refundedAt: new Date('2026-12-05T10:00:00.000Z'), telegramPaymentChargeId: `charge-refunded-${suffix}` },
    { key: 'refund-pending', userId: owner.id, payerTelegramUserId: owner.telegramUserId, expectedAmountStars: 7, currency: 'XTR', status: 'REFUND_PENDING', paidAt: new Date('2026-12-04T10:00:00.000Z'), refundedAt: null, telegramPaymentChargeId: `charge-pending-refund-${suffix}` },
    { key: 'pending', userId: owner.id, payerTelegramUserId: owner.telegramUserId, expectedAmountStars: 11, currency: 'XTR', status: 'PENDING', paidAt: null, refundedAt: null, telegramPaymentChargeId: null },
    { key: 'cancelled', userId: owner.id, payerTelegramUserId: owner.telegramUserId, expectedAmountStars: 13, currency: 'XTR', status: 'CANCELLED', paidAt: null, refundedAt: null, telegramPaymentChargeId: null },
    { key: 'foreign', userId: foreignOwner.id, payerTelegramUserId: foreignOwner.telegramUserId, expectedAmountStars: 99, currency: 'XTR', status: 'PAID', paidAt: now, refundedAt: null, telegramPaymentChargeId: `charge-foreign-${suffix}` },
    { key: 'wrong-currency', userId: owner.id, payerTelegramUserId: owner.telegramUserId, expectedAmountStars: 17, currency: 'USD', status: 'PAID', paidAt: now, refundedAt: null, telegramPaymentChargeId: `charge-wrong-currency-${suffix}` },
  ];
  const payloads = records.map(({ key }) => `activity-${suffix}-${key}`);
  try {
    await prisma.telegramStarsPayment.createMany({
      data: records.map((record, index) => ({
        invoicePayload: payloads[index], userId: record.userId, payerTelegramUserId: record.payerTelegramUserId,
        expectedAmountStars: record.expectedAmountStars, currency: record.currency, status: record.status,
        paidAt: record.paidAt, refundedAt: record.refundedAt, telegramPaymentChargeId: record.telegramPaymentChargeId,
      })),
    });

    const unauthenticated = await fetch(`${base}/me/stars/transactions?userId=${encodeURIComponent(other.id)}`);
    assert.equal(unauthenticated.status, 401);
    const first = await call('/me/stars/transactions?limit=2', token);
    assert.equal(first.response.status, 200);
    assert.equal(first.data.paymentsEnabled, false);
    assert.equal(first.data.unit, 'XTR');
    assert.deepEqual(first.data.items.map((item: any) => [item.type, item.amountStars, item.status]), [
      ['refund', 5, 'refunded'],
      ['purchase', -7, 'refund_pending'],
    ]);
    assert.ok(first.data.nextCursor);
    const serialized = JSON.stringify(first.data);
    const chargeIds = records.map(({ telegramPaymentChargeId }) => telegramPaymentChargeId).filter((value): value is string => value !== null);
    for (const secret of [...payloads, ...chargeIds, owner.telegramUserId.toString(), other.telegramUserId.toString()]) {
      assert.equal(serialized.includes(secret), false);
    }
    assert.equal(serialized.includes(other.id), false);
    const queryIdentityOverride = await call(`/me/stars/transactions?limit=2&cursor=${encodeURIComponent(first.data.nextCursor)}&userId=${encodeURIComponent(other.id)}`, token);
    const nextPage = await call(`/me/stars/transactions?limit=2&cursor=${encodeURIComponent(first.data.nextCursor)}`, token);
    assert.deepEqual(queryIdentityOverride.data, nextPage.data);
    assert.deepEqual(nextPage.data.items.map((item: any) => [item.type, item.amountStars, item.status]), [
      ['purchase', -5, 'refunded'],
      ['purchase', -2, 'paid'],
    ]);
    assert.equal(nextPage.data.nextCursor, null);
    const otherPage = await call('/me/stars/transactions?limit=20', createSession(other.id));
    assert.equal(otherPage.response.status, 200);
    assert.deepEqual(otherPage.data.items, []);
  } finally {
    await prisma.telegramStarsPayment.deleteMany({ where: { invoicePayload: { in: payloads } } });
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, other.id, foreignOwner.id] } } });
  }
});


test('ME-86 PostgreSQL quota: concurrent reservations, failed retries and midnight generation fence', async () => {
  const ownerA = (await call('/me', creatorToken)).data.id as string;
  const ownerB = (await call('/me', otherToken)).data.id as string;
  const day = new Date('2099-12-11T00:00:00.000Z');
  const tomorrow = new Date('2099-12-12T00:00:00.000Z');
  const keys = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const input = (n: number) => ({ ownerUserId: ownerA, creatorId, generation: 1, clientMessageId: keys[n], usageDate: day, dailyLimit: 2, totalDailyLimit: 2 });
  const isLimit = (error: unknown) => error instanceof MyAiTestChatQuotaError && error.code === 'MY_AI_TEST_CHAT_LIMIT';
  const isStale = (error: unknown) => error instanceof MyAiTestChatQuotaError && error.code === 'MY_AI_TEST_CHAT_STALE_RETRY';
  try {
    const results = await Promise.allSettled([0, 1, 2].map(n => reserveMyAiTestChatTurn(prisma as any, input(n))));
    const accepted = results.flatMap((result, n) => result.status === 'fulfilled' ? [{ n, row: result.value }] : []);
    const rejected = results.findIndex(result => result.status === 'rejected');
    assert.equal(accepted.length, 2, results.map(result => result.status === 'rejected' ? String(result.reason) : 'accepted').join(' | '));
    assert.ok(isLimit((results[rejected] as PromiseRejectedResult).reason));
    await settleMyAiTestChatTurn(prisma as any, accepted[0].row.id, 'FAILED');
    await reserveMyAiTestChatTurn(prisma as any, { ...input(3), creatorId: otherId, ownerUserId: ownerB });
    await assert.rejects(reserveMyAiTestChatTurn(prisma as any, input(accepted[0].n)), isLimit);
    await assert.rejects(reserveMyAiTestChatTurn(prisma as any, { ...input(accepted[1].n), usageDate: tomorrow }), isStale);
    await settleMyAiTestChatTurn(prisma as any, accepted[1].row.id, 'COMPLETED');
    assert.equal((await reserveMyAiTestChatTurn(prisma as any, { ...input(accepted[1].n), usageDate: tomorrow })).duplicate, true);
    await assert.rejects(reserveMyAiTestChatTurn(prisma as any, { ...input(accepted[1].n), usageDate: tomorrow, generation: 2 }), isStale);
    assert.equal(await prisma.myAiTestChatTurn.count({ where: { clientMessageId: { in: keys }, usageDate: day, status: { in: ['RESERVED', 'COMPLETED'] } } }), 2);
  } finally {
    await prisma.myAiTestChatTurn.deleteMany({ where: { creatorId: { in: [creatorId, otherId] }, clientMessageId: { in: keys } } });
  }
});


test('ME-86 HTTP: private preview, canonical Genome, charged duplicate and stale generation after Reset', async () => {
  const ownerId = (await call('/me', creatorToken)).data.id as string;
  const creator = await prisma.creator.create({ data: { displayName: 'Synthetic Preview', slug: `preview-${randomUUID()}`, owners: { create: { userId: ownerId, role: 'OWNER' } } } });
  const genomeId = erosGenomeIdentityFor(creator.id);
  const card = JSON.stringify(erosGenomeCardFor(creator.displayName));
  const tenantId = randomUUID(), policyId = randomUUID();
  const prefix = `/creator/me/personas/${creator.id}/test-chat`;
  const env = { EROS_ENABLED: 'true', EROS_SERVICE_URL: 'http://127.0.0.1:3013', EROS_JWT_SECRET: 'synthetic-preview-jwt-secret-at-least-32-bytes', EROS_WORKER_SIGNING_SECRET: 'synthetic-preview-worker-secret-at-least-32-bytes', EROS_WORKER_TENANT_ID: tenantId, GPOINT_CHAT_POLICY_TENANT_ID: tenantId, GPOINT_TERMS_URL: 'https://gpoint.example/terms', GPOINT_PRIVACY_URL: 'https://gpoint.example/privacy', GPOINT_MY_AI_TEST_CHAT_ENABLED: 'true', GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT: '1', GPOINT_MY_AI_TEST_CHAT_TOTAL_DAILY_LIMIT: '10', GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT: 'false' };
  const previous = new Map(Object.keys(env).map(key => [key, process.env[key]]));
  const previousFetch = globalThis.fetch;
  const sessions = new Map<string, { instance: string; session: string; archived: boolean }>();
  let sendCalls = 0, archiveCalls = 0;
  let retiredInstanceId: string | null = null;
  let reuseRetiredInstanceOnce = false;
  try {
    await prisma.creatorProfile.create({ data: { creatorId: creator.id, status: 'APPROVED', erosGenomeId: genomeId, personaGenomeJson: card } });
    await prisma.telegramChannel.create({ data: { creatorId: creator.id, telegramChatId: `preview-${randomUUID()}`, status: 'CONNECTED' } });
    await prisma.gpointChatPolicyProfile.create({ data: { id: policyId, sourceTenantId: tenantId, version: 1, termsVersion: 'preview-terms-v1', privacyVersion: 'preview-privacy-v1', status: 'active', effectiveFrom: new Date('2026-01-01'), rules: { minimum_age: 18, ai_disclosure_required: true, self_attestation_allowed: true } } });
    const now = new Date();
    await prisma.gpointAgeAssurance.create({ data: { id: randomUUID(), sourceTenantId: tenantId, userId: ownerId, ageBand: 'adult', status: 'verified', method: 'document', verifiedAt: now, version: 1 } });
    await prisma.gpointChatConsent.createMany({ data: [ { id: randomUUID(), sourceTenantId: tenantId, userId: ownerId, purpose: 'terms_of_use', grantedAt: now, policyVersion: 'preview-terms-v1' }, { id: randomUUID(), sourceTenantId: tenantId, userId: ownerId, purpose: 'privacy_policy', grantedAt: now, policyVersion: 'preview-privacy-v1' } ] });
    await prisma.gpointAiDisclosureReceipt.create({ data: { id: randomUUID(), sourceTenantId: tenantId, userId: ownerId, policyProfileId: policyId, policyVersion: 1, channel: 'gpoint_creator_policy_notice', receiptKey: randomUUID(), displayedAt: now, memoryOptIn: false } });
    Object.assign(process.env, env);
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.origin !== env.EROS_SERVICE_URL) return previousFetch(input, init);
      const bearer = new Headers(init?.headers).get('authorization') ?? '';
      const user = JSON.parse(Buffer.from(bearer.split('.')[1], 'base64url').toString()).sub as string;
      assert.notEqual(user, erosIdentityFor({ userId: ownerId, creatorId: creator.id }).userId);
      if (url.pathname === '/comp/chat/start') {
        assert.equal(JSON.parse(String(init?.body)).genome_id, genomeId);
        if (reuseRetiredInstanceOnce) {
          reuseRetiredInstanceOnce = false;
          return Response.json({ instance_id: retiredInstanceId, session_id: randomUUID() });
        }
        let session = sessions.get(user);
        if (!session) { session = { instance: randomUUID(), session: randomUUID(), archived: false }; sessions.set(user, session); retiredInstanceId ??= session.instance; }
        return Response.json({ instance_id: session.instance, session_id: session.session });
      }
      const session = sessions.get(user);
      assert.ok(session);
      if (url.pathname === `/comp/chat/${user}/sessions`) return Response.json({ sessions: session.archived ? [] : [{ instance_id: session.instance, session_id: session.session, channel: 'text', last_active_at: now.toISOString() }] });
      if (url.pathname === `/comp/instance/${session.instance}/sessions` && init?.method === 'DELETE') { archiveCalls++; session.archived = true; return Response.json({ archived_sessions: 1 }); }
      if (url.pathname === `/bff/v1/comp/chat/${session.session}/history`) return Response.json({ messages: [], total: 0 });
      if (url.pathname === `/comp/chat/${session.session}/message/stream`) { assert.equal(session.archived, false); sendCalls++; return Response.json({ code: 'duplicate_in_progress' }, { status: 409 }); }
      assert.fail(`Unexpected preview request ${url.pathname}`);
    };
    assert.equal((await call(prefix, otherToken)).response.status, 404);
    await prisma.creatorProfile.update({ where: { creatorId: creator.id }, data: { erosGenomeId: randomUUID() } });
    assert.equal((await call(`${prefix}/start`, creatorToken, 'POST', {})).data.code, 'MY_AI_TEST_CHAT_PERSONA_UPDATING');
    await prisma.creatorProfile.update({ where: { creatorId: creator.id }, data: { erosGenomeId: genomeId } });
    process.env.GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT = 'true';
    assert.equal((await call(prefix, creatorToken)).data.enabled, false);
    process.env.GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT = 'false';
    const start = await call(`${prefix}/start`, creatorToken, 'POST', {});
    assert.equal(start.response.status, 201, JSON.stringify(start.data)); assert.equal(start.data.generation, 1);
    const message = { clientMessageId: randomUUID(), text: 'Synthetic test', generation: 1 };
    const duplicate = await call(`${prefix}/messages`, creatorToken, 'POST', message);
    assert.equal(duplicate.response.status, 409, JSON.stringify(duplicate.data));
    assert.equal(sendCalls, 1);
    assert.equal((await call(`${prefix}/messages`, creatorToken, 'POST', { ...message, clientMessageId: randomUUID() })).response.status, 429);
    const resetRequestId = randomUUID();
    const resetBody = { resetRequestId, generation: 1 };
    reuseRetiredInstanceOnce = true;
    const reusedInstance = await call(`${prefix}/reset`, creatorToken, 'POST', resetBody);
    assert.equal(reusedInstance.response.status, 409, 'the retired Eros instance is rejected for the new identity');
    const startPending = await prisma.myAiTestChat.findUniqueOrThrow({ where: { ownerUserId_creatorId: { ownerUserId: ownerId, creatorId: creator.id } }, select: { status: true, archivedInstanceId: true } });
    assert.equal(startPending.status, 'START_PENDING');
    assert.equal(startPending.archivedInstanceId, retiredInstanceId, 'the retired instance fence survives retry');
    const reset = await call(`${prefix}/reset`, creatorToken, 'POST', resetBody);
    assert.equal(reset.response.status, 201, JSON.stringify(reset.data)); assert.equal(reset.data.generation, 2); assert.equal(reset.data.remaining, 0);
    assert.equal(sessions.size, 2); assert.equal(archiveCalls, 1);
    assert.equal((await call(`${prefix}/reset`, creatorToken, 'POST', resetBody)).data.generation, 2);
    assert.equal((await call(`${prefix}/messages`, creatorToken, 'POST', { ...message, clientMessageId: randomUUID() })).data.code, 'MY_AI_TEST_CHAT_RESET_STALE');
    assert.equal((await call(`${prefix}/reset`, creatorToken, 'POST', { ...resetBody, resetRequestId: randomUUID() })).data.code, 'MY_AI_TEST_CHAT_RESET_STALE');
    assert.equal(sendCalls, 1); assert.equal(archiveCalls, 1);
    assert.equal(await prisma.erosRelationshipMapping.count({ where: { creatorId: creator.id } }), 0);
    assert.equal(await prisma.myAiTestChatArchive.count({ where: { creatorId: creator.id } }), 1);
    const archived = [...sessions.values()].find(session => session.instance === retiredInstanceId);
    assert.equal(archived?.archived, true);
    const mapping = await prisma.myAiTestChat.findUniqueOrThrow({ where: { ownerUserId_creatorId: { ownerUserId: ownerId, creatorId: creator.id } } });
    assert.notEqual(mapping.erosUserId, [...sessions.keys()][0], 'GPoint uses its new test identity after Reset');
    assert.equal(mapping.archivedInstanceId, null, 'the old instance fence clears only after the new instance is accepted');
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of previous) value === undefined ? delete process.env[key] : process.env[key] = value;
    await prisma.myAiTestChatTurn.deleteMany({ where: { creatorId: creator.id } });
    await prisma.myAiTestChatArchive.deleteMany({ where: { creatorId: creator.id } });
    await prisma.myAiTestChat.deleteMany({ where: { creatorId: creator.id } });
    await prisma.gpointAiDisclosureReceipt.deleteMany({ where: { policyProfileId: policyId } });
    await prisma.gpointChatConsent.deleteMany({ where: { sourceTenantId: tenantId } });
    await prisma.gpointAgeAssurance.deleteMany({ where: { sourceTenantId: tenantId } });
    await prisma.gpointChatPolicyProfile.deleteMany({ where: { id: policyId } });
    await prisma.telegramChannel.deleteMany({ where: { creatorId: creator.id } });
    await prisma.creatorProfile.deleteMany({ where: { creatorId: creator.id } });
    await prisma.creatorOwner.deleteMany({ where: { creatorId: creator.id } });
    await prisma.creator.delete({ where: { id: creator.id } });
  }
});

test('post comments enforce ownership and persist reports', async () => {
  await prisma.creatorProfile.update({where:{creatorId},data:{status:'APPROVED'}});
  const post = await prisma.post.create({data:{creatorId,type:'TEXT',status:'PUBLISHED',caption:'Comment fixture'}});
  const created = await call(`/feed/${post.id}/comments`, creatorToken, 'POST', {text:'Integration comment'});
  assert.equal(created.response.status, 201);
  const list = await call(`/feed/${post.id}/comments`, creatorToken);
  assert.ok(list.data.items.some((x:any) => x.id === created.data.id && x.canDelete));
  const forbidden = await call(`/feed/${post.id}/comments/${created.data.id}`, otherToken, 'DELETE');
  assert.equal(forbidden.response.status, 404);
  const report = await call(`/feed/${post.id}/comments/${created.data.id}/report`, otherToken, 'POST', {reason:'OTHER'});
  assert.equal(report.response.status, 201);
  const removed = await call(`/feed/${post.id}/comments/${created.data.id}`, creatorToken, 'DELETE');
  assert.equal(removed.response.status, 200);
});

test('read-through resumes a signed bounded cursor and isolates later messages in PostgreSQL', async () => {
  const { markErosAssistantMessagesReadThrough, syncErosAssistantMessageStates } = await import('../src/eros-adapter.js');
  const user = await prisma.user.findFirstOrThrow({ where: { id: (await prisma.creatorOwner.findFirstOrThrow({ where: { creatorId } })).userId } });
  const sessionId = '7f43ff08-7bf9-5647-9dc2-bb4a46f8edc1';
  const messages = Array.from({ length: 270 }, (_, i) => ({
    id: 'reply_' + i, role: 'assistant', content: '', sent_at: new Date(1700000000000 + i * 1000).toISOString(),
  }));
  const eros = { async history(_user: string, _session: string, limit = 50, before?: string, around?: string) {
    if (around) { const found = messages.find(m => m.id === around); return { messages: found ? [found] : [], total: found ? 1 : 0 }; }
    const end = messages.findIndex(message => message.id === before);
    assert.ok(end >= 0);
    const page = messages.slice(Math.max(0, end - limit), end);
    return { messages: page, total: page.length };
  } };
  try {
    await syncErosAssistantMessageStates(prisma, user.id, creatorId, sessionId, [messages[260], messages[261]]);
    const secret = 'integration-read-cursor-secret-at-least-32-bytes';
    const first = await markErosAssistantMessagesReadThrough(prisma, eros, user.id, creatorId, sessionId, 'eros-user', 'reply_260', secret);
    assert.equal(first.complete, false);
    assert.ok(first.nextCursor);
    let cursor = first.nextCursor;
    for (;;) {
      const result = await markErosAssistantMessagesReadThrough(prisma, eros, user.id, creatorId, sessionId, 'eros-user', 'reply_260', secret, cursor);
      if (result.complete) break;
      assert.ok(result.nextCursor);
      cursor = result.nextCursor;
    }
    assert.equal(await prisma.erosAssistantMessageState.count({ where: { userId: user.id, creatorId, sessionId, readAt: null } }), 1);
    assert.equal(await prisma.erosAssistantMessageState.count({ where: { userId: user.id, creatorId, sessionId, readAt: { not: null } } }), 261);
  } finally {
    await prisma.erosAssistantMessageState.deleteMany({ where: { userId: user.id, creatorId, sessionId } });
  }
});

test('chat history reports scoped unread totals and read receipts persist across pages', async () => {
  const tenant = randomUUID(), sessionId = randomUUID(), instanceId = randomUUID();
  const user = await prisma.user.create({ data: { id: randomUUID(), telegramUserId: BigInt(Date.now()) * 1000n + 601n, telegramUsername: 'eros_test_reader' } });
  const creator = await prisma.creator.create({ data: { id: randomUUID(), displayName: 'Synthetic reader', slug: 'eros-test-reader' } });
  const policyId = randomUUID();
  const env = { NODE_ENV: 'test', EROS_ENABLED: 'true', EROS_DATA_MODE: 'synthetic', EROS_TEST_USER_IDS: user.id, EROS_TEST_CREATOR_IDS: creator.id,
    EROS_SERVICE_URL: 'http://127.0.0.1:3013', EROS_JWT_SECRET: 'synthetic-history-test-secret-at-least-32-bytes',
    GPOINT_CHAT_POLICY_TENANT_ID: tenant, DATABASE_URL: process.env.DATABASE_URL! };
  const previous = new Map(Object.keys(env).map(key => [key, process.env[key]]));
  const previousFetch = globalThis.fetch;
  try {
    await prisma.creatorProfile.create({ data: { creatorId: creator.id, status: 'APPROVED' } });
    await prisma.erosRelationshipMapping.create({ data: { userId: user.id, creatorId: creator.id, instanceId } });
    await prisma.gpointChatPolicyProfile.create({ data: { id: policyId, sourceTenantId: tenant, version: 1, termsVersion: 'test-terms', privacyVersion: 'test-privacy', status: 'active', effectiveFrom: new Date('2026-01-01'), rules: { minimum_age: 18, ai_disclosure_required: true } } });
    await prisma.gpointAgeAssurance.create({ data: { id: randomUUID(), sourceTenantId: tenant, userId: user.id, ageBand: 'adult', status: 'verified', method: 'document', verifiedAt: new Date(), version: 1 } });
    const messages = Array.from({ length: 75 }, (_, i) => ({ id: 'history_' + i, role: i % 2 ? 'user' : 'assistant', content: 'Synthetic', sent_at: new Date(1700000000000 + i * 1000).toISOString() }));
    const { syncErosAssistantMessageStates } = await import('../src/eros-adapter.js');
    await syncErosAssistantMessageStates(prisma, user.id, creator.id, sessionId, messages);
    Object.assign(process.env, env);
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.origin !== env.EROS_SERVICE_URL) return previousFetch(input, init);
      if (url.pathname.endsWith('/sessions')) return Response.json({ sessions: [{ instance_id: instanceId, session_id: sessionId, channel: 'text', last_active_at: new Date().toISOString() }] });
      if (url.pathname === `/bff/v1/comp/chat/${sessionId}/history`) {
        const before = url.searchParams.get('before'), end = before ? messages.findIndex(m => m.id === before) : messages.length;
        assert.ok(end >= 0);
        const page = messages.slice(Math.max(0, end - Number(url.searchParams.get('limit'))), end);
        return Response.json({ messages: page, total: page.length });
      }
      assert.fail('Unexpected Eros request');
    };
    const { MessagesController } = await import('../src/messages.js');
    const controller = new MessagesController();
    const headers = { authorization: `Bearer ${createSession(user.id)}` };
    const latest = await controller.history(creator.id, headers);
    assert.equal(latest.unreadCount, 38);
    assert.ok(latest.nextCursor);
    const older = await controller.history(creator.id, headers, latest.nextCursor);
    assert.equal(older.items[0].id, 'history_0');
    await controller.read(creator.id, headers, { messageIds: ['history_0', 'history_2'] });
    assert.equal((await controller.history(creator.id, headers)).unreadCount, 36);
    assert.equal((await prisma.erosAssistantMessageState.findUniqueOrThrow({ where: { userId_creatorId_sessionId_messageId: { userId: user.id, creatorId: creator.id, sessionId, messageId: 'history_4' } } })).readAt, null);
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of previous) value === undefined ? delete process.env[key] : process.env[key] = value;
    await prisma.erosAssistantMessageState.deleteMany({ where: { userId: user.id } });
    await prisma.erosRelationshipMapping.deleteMany({ where: { userId: user.id } });
    await prisma.gpointAgeAssurance.deleteMany({ where: { userId: user.id } });
    await prisma.gpointChatPolicyProfile.deleteMany({ where: { id: policyId } });
    await prisma.creatorProfile.deleteMany({ where: { creatorId: creator.id } });
    await prisma.creator.delete({ where: { id: creator.id } });
    await prisma.user.delete({ where: { id: user.id } });
  }
});
