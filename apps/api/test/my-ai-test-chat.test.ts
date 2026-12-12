import assert from 'node:assert/strict';
import test from 'node:test';
import { erosIdentityFor, erosGenomeIdentityFor, erosGenomeCardFor } from '../src/eros-adapter.js';
import { myAiTestChatGenomeReady, matchesTestChatGeneration, myAiTestChatConfig, myAiTestChatIdentityFor, MyAiTestChatQuotaError, reserveMyAiTestChatResetCapacity, reserveMyAiTestChatTurn, settleMyAiTestChatTurn, suspendIdleMyAiTestChatsOnce } from '../src/my-ai-test-chat.js';
import { isVerifiedMyAiTestChatIdentity } from '../src/eros-world-enrollment.js';

const ownerA = 'user_owner_a';
const ownerB = 'user_owner_b';
const creatorA = 'creator_a';

test('test-chat identity is stable and isolated from real and LAB identity namespaces', () => {
  const first = myAiTestChatIdentityFor(ownerA, creatorA, 1);
  assert.deepEqual(myAiTestChatIdentityFor(ownerA, creatorA, 1), first);
  assert.notDeepEqual(myAiTestChatIdentityFor(ownerA, creatorA, 2), first);
  assert.notDeepEqual(myAiTestChatIdentityFor(ownerB, creatorA, 1), first);
  assert.notDeepEqual(myAiTestChatIdentityFor(ownerA, 'creator_b', 1), first);
  assert.notEqual(first.erosUserId, erosIdentityFor({ userId: ownerA, creatorId: creatorA }).userId);
  assert.notEqual(first.erosUserId, erosIdentityFor({ userId: ownerA, creatorId: creatorA, testPersona: true }).userId);
  for (const id of Object.values(first)) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
});

test('ME-86 Test Chat remains enabled with World=false; Full World separately fails closed', () => {
  for (const env of [
    {},
    { GPOINT_MY_AI_TEST_CHAT_ENABLED: 'false', GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT: '30', GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT: 'true' },
    { GPOINT_MY_AI_TEST_CHAT_ENABLED: 'true', GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT: '0', GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT: 'true' },
    { GPOINT_MY_AI_TEST_CHAT_ENABLED: 'true', GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT: 'many', GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT: 'true' },
    { GPOINT_MY_AI_TEST_CHAT_ENABLED: 'true', GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT: '30', EROS_ENABLED: 'false' },
  ]) {
    assert.equal(myAiTestChatConfig(env as NodeJS.ProcessEnv).enabled, false);
  }
  const full = myAiTestChatConfig({
    GPOINT_MY_AI_TEST_CHAT_ENABLED: 'true',
    GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT: '7',
    GPOINT_MY_AI_TEST_CHAT_TOTAL_DAILY_LIMIT: '10',
    GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT: 'true',
    EROS_ENABLED: 'true',
    GPOINT_MY_AI_TEST_CHAT_MAX_DAILY_RESETS: '2',
    GPOINT_MY_AI_TEST_CHAT_MAX_ACTIVE_WORLDS: '3',
    GPOINT_MY_AI_TEST_CHAT_WORLD_DAILY_BUDGET_CENTS: '500',
    GPOINT_MY_AI_TEST_CHAT_WORLD_BUDGET_APPROVED: 'true',
    GPOINT_MY_AI_TEST_CHAT_ERASURE_POLICY_APPROVED: 'true',
    EROS_WORLD_ENROLLMENT_REQUIRED: 'true',
    EROS_USER_ERASE_SECRET: 'synthetic-only-erase-secret-is-at-least-32-bytes',
    EROS_WORLD_LIFECYCLE_ACL_READY: 'true',
  });
  assert.equal(full.enabled, true);
  assert.equal(full.fullWorldEnabled, false, 'a configured budget is not an implemented spend cap');
  assert.equal(full.lifecycleAclReady, true);
  assert.equal(full.lifecycleReady, true);
  const base = myAiTestChatConfig({ GPOINT_MY_AI_TEST_CHAT_ENABLED: 'true', GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT: '30', GPOINT_MY_AI_TEST_CHAT_TOTAL_DAILY_LIMIT: '60', GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT: 'false', EROS_ENABLED: 'true' });
  assert.equal(base.enabled, true);
  assert.equal(base.fullWorldEnabled, false);
  const lifecycleOnly = myAiTestChatConfig({ EROS_ENABLED: 'true' });
  assert.equal(lifecycleOnly.enabled, false);
  assert.equal(lifecycleOnly.lifecycleReady, true, 'the lifecycle tick can recover pending base-mode resets');
  assert.equal(myAiTestChatConfig({
    GPOINT_MY_AI_TEST_CHAT_ENABLED: 'true',
    GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT: '7',
    GPOINT_MY_AI_TEST_CHAT_TOTAL_DAILY_LIMIT: '10',
    GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT: 'true',
    EROS_ENABLED: 'true',
  }).fullWorldEnabled, false);
  assert.equal(myAiTestChatConfig({
    GPOINT_MY_AI_TEST_CHAT_ENABLED: 'true',
    GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT: '7',
    GPOINT_MY_AI_TEST_CHAT_TOTAL_DAILY_LIMIT: '10',
    GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT: 'true',
    GPOINT_MY_AI_TEST_CHAT_MAX_DAILY_RESETS: '2',
    GPOINT_MY_AI_TEST_CHAT_MAX_ACTIVE_WORLDS: '3',
    GPOINT_MY_AI_TEST_CHAT_WORLD_DAILY_BUDGET_CENTS: '500',
    GPOINT_MY_AI_TEST_CHAT_WORLD_BUDGET_APPROVED: 'true',
    EROS_WORLD_ENROLLMENT_REQUIRED: 'true', EROS_ENABLED: 'true',
    EROS_USER_ERASE_SECRET: 'synthetic-only-erase-secret-is-at-least-32-bytes',
  }).fullWorldEnabled, false, 'irreversible erasure policy must be approved independently of the spend gate');
});

test('Unenroll proof accepts only the server-generated My AI Test Chat namespace identity', () => {
  const identity = myAiTestChatIdentityFor(ownerA, creatorA, 4);
  assert.equal(isVerifiedMyAiTestChatIdentity(identity.erosUserId, { ownerUserId: ownerA, creatorId: creatorA, generation: 4 }), true);
  assert.equal(isVerifiedMyAiTestChatIdentity(erosIdentityFor({ userId: ownerA, creatorId: creatorA }).userId, { ownerUserId: ownerA, creatorId: creatorA, generation: 4 }), false);
  assert.equal(isVerifiedMyAiTestChatIdentity(identity.erosUserId, { ownerUserId: ownerB, creatorId: creatorA, generation: 4 }), false);
  assert.equal(isVerifiedMyAiTestChatIdentity(identity.erosUserId, { ownerUserId: ownerA, creatorId: creatorA, generation: 3 }), false);
});

function quotaDb() {
  const rows: Array<any> = [];
  let tail = Promise.resolve();
  const tx = {
    $queryRawUnsafe: async () => [],
    myAiTestChatTurn: {
      findUnique: async ({ where }: any) => rows.find((row) => row.creatorId === where.creatorId_clientMessageId.creatorId &&
        row.clientMessageId === where.creatorId_clientMessageId.clientMessageId) ?? null,
      count: async ({ where }: any) => rows.filter((row) => (!where.creatorId || row.creatorId === where.creatorId) && row.usageDate.getTime() === where.usageDate.getTime() && where.status.in.includes(row.status)).length,
      create: async ({ data }: any) => { const row = { id: `turn_${rows.length + 1}`, ...data }; rows.push(row); return row; },
      updateMany: async ({ where, data }: any) => { const row = rows.find((item) => item.id === where.id && item.status === where.status); if (!row) return { count: 0 }; Object.assign(row, data); return { count: 1 }; },
    },
  };
  return {
    rows,
    async $transaction<T>(callback: (tx: any) => Promise<T>): Promise<T> {
      let release!: () => void;
      const previous = tail;
      tail = new Promise<void>((resolve) => { release = resolve; });
      await previous;
      try { return await callback(tx); } finally { release(); }
    },
  };
}
test('daily reservations serialize concurrent turns and retry with the same key consumes one slot', async () => {
  const db = quotaDb();
  const day = new Date('2026-12-11T21:15:00.000Z');
  const input = (n: number) => ({ ownerUserId: ownerA, creatorId: creatorA, generation: 1, clientMessageId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, usageDate: day, dailyLimit: 3, totalDailyLimit: 5 });
  const first = await reserveMyAiTestChatTurn(db as any, input(1));
  assert.equal(first.duplicate, false);
  assert.equal((await reserveMyAiTestChatTurn(db as any, input(1))).duplicate, true);
  const concurrent = await Promise.allSettled([reserveMyAiTestChatTurn(db as any, input(2)), reserveMyAiTestChatTurn(db as any, input(3)), reserveMyAiTestChatTurn(db as any, input(4))]);
  assert.equal(concurrent.filter((result) => result.status === 'fulfilled').length, 2);
  const rejected = concurrent.find((result) => result.status === 'rejected') as PromiseRejectedResult;
  assert.ok(rejected.reason instanceof MyAiTestChatQuotaError);
  assert.equal(rejected.reason.code, 'MY_AI_TEST_CHAT_LIMIT');
  assert.equal(db.rows.filter((row) => row.status !== 'FAILED').length, 3);
  await settleMyAiTestChatTurn(db as any, first.id, 'FAILED');
  assert.equal((await reserveMyAiTestChatTurn(db as any, input(1))).duplicate, true);
  assert.equal(db.rows.filter((row) => row.status !== 'FAILED').length, 3);
});

test('same idempotency key cannot be reused across a reset generation or owner', async () => {
  const db = quotaDb();
  const base = { ownerUserId: ownerA, creatorId: creatorA, generation: 1, clientMessageId: '00000000-0000-4000-8000-000000000001', usageDate: new Date('2026-12-11T00:00:00.000Z'), dailyLimit: 5, totalDailyLimit: 10 };
  await reserveMyAiTestChatTurn(db as any, base);
  await assert.rejects(reserveMyAiTestChatTurn(db as any, { ...base, generation: 2 }), (error: unknown) => error instanceof MyAiTestChatQuotaError && error.code === 'MY_AI_TEST_CHAT_STALE_RETRY');
  await assert.rejects(reserveMyAiTestChatTurn(db as any, { ...base, ownerUserId: ownerB }), (error: unknown) => error instanceof MyAiTestChatQuotaError && error.code === 'MY_AI_TEST_CHAT_STALE_RETRY');
});

test('daily Reset limit counts pending reservations across creators under one owner lock', async () => {
  const completed = [{ ownerUserId: ownerA, resetRequestedAt: new Date('2026-12-12T03:00:00Z') }];
  const reserved: Array<{ ownerUserId: string; resetReservedAt: Date }> = [];
  let tail = Promise.resolve();
  const db = {
    async $transaction<T>(callback: (tx: any) => Promise<T>): Promise<T> {
      let release!: () => void;
      const previous = tail;
      tail = new Promise<void>((resolve) => { release = resolve; });
      await previous;
      try {
        return await callback({
          $queryRaw: async () => [],
          myAiTestChatArchive: { count: async ({ where }: any) => completed.filter((r) => r.ownerUserId === where.ownerUserId && r.resetRequestedAt >= where.resetRequestedAt.gte).length },
          myAiTestChat: { count: async ({ where }: any) => reserved.filter((r) => r.ownerUserId === where.ownerUserId && r.resetReservedAt >= where.resetReservedAt.gte).length },
        });
      } finally { release(); }
    },
  };
  const now = new Date('2026-12-12T14:00:00Z');
  const reserve = async (creator: string) => db.$transaction(async (tx) => {
    await reserveMyAiTestChatResetCapacity(tx, ownerA, now, 2);
    reserved.push({ ownerUserId: ownerA, resetReservedAt: now });
    return creator;
  });
  const concurrent = await Promise.allSettled([reserve('creator_a'), reserve('creator_b')]);
  assert.equal(concurrent.filter((r) => r.status === 'fulfilled').length, 1);
  const failure = concurrent.find((r) => r.status === 'rejected') as PromiseRejectedResult;
  assert.equal(failure.reason.status, 429);
  assert.equal(reserved.length, 1);
});


test('failed retry must recheck both limits after another turn uses its released slot', async () => {
  const db = quotaDb();
  const day = new Date('2026-12-11T21:15:00Z');
  const input = (n: number, creatorId = creatorA) => ({ ownerUserId: ownerA, creatorId, generation: 1, clientMessageId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, usageDate: day, dailyLimit: 1, totalDailyLimit: 1 });
  const first = await reserveMyAiTestChatTurn(db as any, input(1));
  await settleMyAiTestChatTurn(db as any, first.id, 'FAILED');
  const replacement = await reserveMyAiTestChatTurn(db as any, input(2));
  await assert.rejects(reserveMyAiTestChatTurn(db as any, input(1)), (e: unknown) => e instanceof MyAiTestChatQuotaError && e.code === 'MY_AI_TEST_CHAT_LIMIT');
  await settleMyAiTestChatTurn(db as any, replacement.id, 'FAILED');
  await reserveMyAiTestChatTurn(db as any, input(3, 'creator_b'));
  await assert.rejects(reserveMyAiTestChatTurn(db as any, input(1)), (e: unknown) => e instanceof MyAiTestChatQuotaError && e.code === 'MY_AI_TEST_CHAT_LIMIT');
});

test('a message ID cannot cross reset generations at midnight', async () => {
  const db = quotaDb();
  const input = { ownerUserId: ownerA, creatorId: creatorA, generation: 1, clientMessageId: '00000000-0000-4000-8000-000000000001', usageDate: new Date('2026-12-11T23:59:59Z'), dailyLimit: 1, totalDailyLimit: 2 };
  const prior = await reserveMyAiTestChatTurn(db as any, input);
  const next = { ...input, usageDate: new Date('2026-12-12T00:00:00Z') };
  await assert.rejects(reserveMyAiTestChatTurn(db as any, next), (e: unknown) => e instanceof MyAiTestChatQuotaError && e.code === 'MY_AI_TEST_CHAT_STALE_RETRY');
  await settleMyAiTestChatTurn(db as any, prior.id, 'COMPLETED');
  assert.equal((await reserveMyAiTestChatTurn(db as any, next)).duplicate, true);
  await assert.rejects(reserveMyAiTestChatTurn(db as any, { ...next, generation: 2 }), (e: unknown) => e instanceof MyAiTestChatQuotaError && e.code === 'MY_AI_TEST_CHAT_STALE_RETRY');
});

test('preview rejects unconfirmed legacy genome and pending sync even with matching names', () => {
  const card = JSON.stringify(erosGenomeCardFor('Maya'));
  const canonical = erosGenomeIdentityFor(creatorA);
  assert.equal(myAiTestChatGenomeReady(creatorA, canonical, card, 'Maya', false), true);
  assert.equal(myAiTestChatGenomeReady(creatorA, canonical, card, 'Maya', true), false);
  assert.equal(myAiTestChatGenomeReady(creatorA, '00000000-0000-4000-8000-000000000001', card, 'Maya', false), false);
  assert.equal(myAiTestChatGenomeReady(creatorA, canonical, card, 'Changed', false), false);
});

test('generation fence rejects missing and stale client generations', () => {
  assert.equal(matchesTestChatGeneration({ generation: 2 }, 2), true);
  for (const value of [undefined, null, 1, 3, '2', 1.5, 0]) assert.equal(matchesTestChatGeneration({ generation: 2 }, value), false);
  assert.equal(matchesTestChatGeneration(null, 2), false);
});

test('idle lifecycle un-enrolls only after the configured TTL and preserves the identity for return', async () => {
  const now = new Date('2026-12-12T12:00:00Z');
  const identity = myAiTestChatIdentityFor(ownerA, creatorA, 1);
  const row: any = {
    id: 'chat_1', ownerUserId: ownerA, creatorId: creatorA, generation: 1, status: 'ACTIVE',
    erosUserId: identity.erosUserId, instanceId: '60000000-0000-4000-8000-000000000001',
    sessionId: '50000000-0000-4000-8000-000000000001', archivedErosUserId: null,
    archivedInstanceId: null, leaseToken: null, leaseExpiresAt: null,
    lastActivityAt: new Date('2026-12-11T11:00:00Z'),
    creator: { owners: [{ userId: ownerA, role: 'OWNER' }], telegramChannel: { status: 'CONNECTED' } },
  };
  const db = lifecycleDb([row]);
  const calls: unknown[][] = [];
  const eros: any = {
    async sessions(userId: string) {
      assert.equal(userId, identity.erosUserId);
      return [{ sessionId: row.sessionId, instanceId: row.instanceId, lastActiveAt: now.toISOString(), channel: 'text' }];
    },
    async unenrollMyAiTestChatWorld(...args: unknown[]) { calls.push(args); },
  };
  const env = lifecycleEnv();
  assert.equal(await suspendIdleMyAiTestChatsOnce(db, env, now, eros), 1);
  assert.equal(row.status, 'INACTIVE');
  assert.equal(row.erosUserId, identity.erosUserId);
  assert.equal(row.instanceId, '60000000-0000-4000-8000-000000000001');
  assert.equal(row.leaseToken, null);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], [identity.erosUserId, row.sessionId, row.instanceId, { ownerUserId: ownerA, creatorId: creatorA, generation: 1 }]);
});

test('reset-pending lifecycle completes old-generation cleanup after API restart without creating a new session', async () => {
  const now = new Date('2026-12-12T12:00:00Z');
  const oldIdentity = myAiTestChatIdentityFor(ownerA, creatorA, 1);
  const newIdentity = myAiTestChatIdentityFor(ownerA, creatorA, 2);
  const row: any = {
    id: 'chat_2', ownerUserId: ownerA, creatorId: creatorA, generation: 2, status: 'RESET_PENDING',
    erosUserId: newIdentity.erosUserId, instanceId: null, sessionId: null,
    archivedErosUserId: oldIdentity.erosUserId, archivedInstanceId: '60000000-0000-4000-8000-000000000002',
    archivedWorldEnrolled: true, resetReservedAt: now,
    leaseToken: null, leaseExpiresAt: null, lastActivityAt: null,
    creator: { owners: [{ userId: ownerA, role: 'OWNER' }], telegramChannel: { status: 'CONNECTED' } },
  };
  const db = lifecycleDb([row]);
  const calls: unknown[][] = [];
  let archiveCalls = 0;
  let eraseCalls = 0;
  const eros: any = {
    async sessions(userId: string) {
      assert.equal(userId, oldIdentity.erosUserId);
      // Simulates Archive succeeding while its response is lost, followed by
      // process restart: known instance remains but active-session list is empty.
      return [];
    },
    async unenrollMyAiTestChatWorld(...args: unknown[]) { calls.push(args); },
    async archiveSessions() { archiveCalls += 1; },
    async eraseMyAiTestChatUser(userId: string) { assert.equal(userId, oldIdentity.erosUserId); eraseCalls += 1; },
    async startSession() { assert.fail('Lifecycle recovery must not start a new session'); },
  };
  assert.equal(await suspendIdleMyAiTestChatsOnce(db, lifecycleEnv(), now, eros), 1);
  assert.equal(row.status, 'START_PENDING');
  assert.equal(row.erosUserId, newIdentity.erosUserId);
  assert.equal(row.leaseToken, null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], oldIdentity.erosUserId);
  assert.deepEqual(calls[0][3], { ownerUserId: ownerA, creatorId: creatorA, generation: 1 });
  assert.equal(calls[0][1], null);
  assert.equal(calls[0][2], '60000000-0000-4000-8000-000000000002');
  assert.equal(archiveCalls, 1);
  assert.equal(eraseCalls, 1);
  assert.equal(db.archives.length, 1);
});

test('failed Unenroll remains pending and is retried without losing the test identity', async () => {
  const now = new Date('2026-12-12T12:00:00Z');
  const identity = myAiTestChatIdentityFor(ownerA, creatorA, 3);
  const row: any = {
    id: 'chat_3', ownerUserId: ownerA, creatorId: creatorA, generation: 3, status: 'ACTIVE',
    erosUserId: identity.erosUserId, instanceId: '60000000-0000-4000-8000-000000000003',
    sessionId: '50000000-0000-4000-8000-000000000003', archivedErosUserId: null,
    archivedInstanceId: null, leaseToken: null, leaseExpiresAt: null,
    lastActivityAt: new Date('2026-12-10T12:00:00Z'),
    creator: { owners: [{ userId: ownerA, role: 'OWNER' }], telegramChannel: { status: 'CONNECTED' } },
  };
  const db = lifecycleDb([row]);
  let failOnce = true;
  const eros: any = {
    async sessions(userId: string) {
      assert.equal(userId, identity.erosUserId);
      return [{ sessionId: row.sessionId, instanceId: row.instanceId, lastActiveAt: now.toISOString(), channel: 'text' }];
    },
    async unenrollMyAiTestChatWorld() {
      if (failOnce) { failOnce = false; throw new Error('temporary'); }
    },
  };
  assert.equal(await suspendIdleMyAiTestChatsOnce(db, lifecycleEnv(), now, eros), 0);
  assert.equal(row.status, 'WORLD_SUSPEND_PENDING');
  assert.equal(row.erosUserId, identity.erosUserId);
  assert.equal(row.leaseToken, null);
  assert.equal(row.lifecycleAttempts, 1);
  assert.equal(row.lifecycleLastErrorCode, 'MY_AI_TEST_CHAT_LIFECYCLE_FAILED');
  assert.equal(row.lifecycleNextAttemptAt.toISOString(), '2026-12-12T12:00:30.000Z');
  assert.equal(await suspendIdleMyAiTestChatsOnce(db, lifecycleEnv(), now, eros), 0, 'not-due failures are not retried on every tick');
  assert.equal(await suspendIdleMyAiTestChatsOnce(db, lifecycleEnv(), new Date(now.getTime() + 30_000), eros), 1);
  assert.equal(row.status, 'INACTIVE');
  assert.equal(row.erosUserId, identity.erosUserId);
  assert.equal(row.lifecycleAttempts, 0);
  assert.equal(row.lifecycleNextAttemptAt, null);
});

test('lifecycle tick resumes idempotent Erasure after API restart without re-enrolling the old identity', async () => {
  const now = new Date('2026-12-12T12:00:00Z');
  const oldIdentity = myAiTestChatIdentityFor(ownerA, creatorA, 1);
  const newIdentity = myAiTestChatIdentityFor(ownerA, creatorA, 2);
  const row: any = {
    id: 'chat_erasure_pending', ownerUserId: ownerA, creatorId: creatorA, generation: 2, status: 'ERASURE_PENDING',
    erosUserId: newIdentity.erosUserId, instanceId: null, sessionId: null,
    archivedErosUserId: oldIdentity.erosUserId, archivedInstanceId: '60000000-0000-4000-8000-000000000004',
    archivedWorldEnrolled: true, resetReservedAt: now,
    leaseToken: null, leaseExpiresAt: null, lastActivityAt: null,
    creator: { owners: [{ userId: ownerA, role: 'OWNER' }], telegramChannel: { status: 'CONNECTED' } },
  };
  const db = lifecycleDb([row]);
  const erased: Array<[string, unknown]> = [];
  const eros: any = {
    async eraseMyAiTestChatUser(userId: string, proof: unknown) { erased.push([userId, proof]); },
    async sessions() { assert.fail('Erasure recovery must not reopen archived sessions'); },
    async unenrollMyAiTestChatWorld() { assert.fail('Unenroll already completed before ERASURE_PENDING'); },
  };
  assert.equal(await suspendIdleMyAiTestChatsOnce(db, lifecycleEnv(), now, eros), 1);
  assert.equal(row.status, 'START_PENDING');
  assert.equal(row.erosUserId, newIdentity.erosUserId);
  assert.equal(row.archivedErosUserId, null);
  assert.equal(row.leaseToken, null);
  assert.deepEqual(erased, [[oldIdentity.erosUserId, { ownerUserId: ownerA, creatorId: creatorA, generation: 1 }]]);
  assert.equal(db.archives.length, 1);
  assert.equal(db.archives[0].erosUserId, oldIdentity.erosUserId);
});

test('Erasure failure backs off persisted ERASURE_PENDING and resumes without replaying prior stages', async () => {
  const now = new Date('2026-12-12T12:00:00Z');
  const oldIdentity = myAiTestChatIdentityFor(ownerA, creatorA, 1);
  const newIdentity = myAiTestChatIdentityFor(ownerA, creatorA, 2);
  const row: any = {
    id: 'chat_erasure_retry', ownerUserId: ownerA, creatorId: creatorA, generation: 2, status: 'RESET_PENDING',
    erosUserId: newIdentity.erosUserId, instanceId: null, sessionId: null,
    archivedErosUserId: oldIdentity.erosUserId, archivedInstanceId: '60000000-0000-4000-8000-000000000005',
    archivedWorldEnrolled: true, resetReservedAt: now,
    leaseToken: null, leaseExpiresAt: null, lastActivityAt: null,
    creator: { owners: [{ userId: ownerA, role: 'OWNER' }], telegramChannel: { status: 'CONNECTED' } },
  };
  const db = lifecycleDb([row]);
  let failErase = true;
  let unenrollCalls = 0;
  let archiveCalls = 0;
  let eraseCalls = 0;
  const eros: any = {
    async sessions() { return [{ sessionId: '50000000-0000-4000-8000-000000000005', instanceId: row.archivedInstanceId, channel: 'text' }]; },
    async unenrollMyAiTestChatWorld() { unenrollCalls++; },
    async archiveSessions() { archiveCalls++; },
    async eraseMyAiTestChatUser() { eraseCalls++; if (failErase) { failErase = false; throw new Error('temporary'); } },
  };
  assert.equal(await suspendIdleMyAiTestChatsOnce(db, lifecycleEnv(), now, eros), 0);
  assert.equal(row.status, 'ERASURE_PENDING');
  assert.equal(row.lifecycleAttempts, 1);
  assert.equal(row.lifecycleNextAttemptAt.toISOString(), '2026-12-12T12:00:30.000Z');
  assert.equal(row.leaseToken, null);
  assert.equal(await suspendIdleMyAiTestChatsOnce(db, lifecycleEnv(), now, eros), 0, 'future retry is excluded before selection');
  assert.equal(await suspendIdleMyAiTestChatsOnce(db, lifecycleEnv(), new Date(now.getTime() + 30_000), eros), 1);
  assert.equal(row.status, 'START_PENDING');
  assert.equal(unenrollCalls, 1);
  assert.equal(archiveCalls, 1);
  assert.equal(eraseCalls, 2);
});

test('cleanup selects due eligible rows before its 100-row cap and ignores base-mode chats', async () => {
  const now = new Date('2026-12-12T12:00:00Z');
  const blocked = Array.from({ length: 120 }, (_, index) => {
    const identity = myAiTestChatIdentityFor(ownerA, `creator_${index}`, 1);
    return {
      id: `leased_${String(index).padStart(3, '0')}`, ownerUserId: ownerA, creatorId: `creator_${index}`, generation: 1,
      status: 'ACTIVE', erosUserId: identity.erosUserId, instanceId: null, sessionId: null, archivedErosUserId: null,
      archivedInstanceId: null, leaseToken: '70000000-0000-4000-8000-000000000001', leaseExpiresAt: new Date(now.getTime() + 60_000),
      lastActivityAt: new Date(now.getTime() - 48 * 60 * 60 * 1000), creator: { owners: [{ userId: ownerA, role: 'OWNER' }], telegramChannel: { status: 'CONNECTED' } },
    };
  });
  const resetIdentity = myAiTestChatIdentityFor(ownerA, 'creator_reset_due', 1);
  const dueReset: any = {
    id: 'reset_due', ownerUserId: ownerA, creatorId: 'creator_reset_due', generation: 2, status: 'RESET_PENDING',
    erosUserId: myAiTestChatIdentityFor(ownerA, 'creator_reset_due', 2).erosUserId, instanceId: null, sessionId: null,
    archivedErosUserId: resetIdentity.erosUserId, archivedInstanceId: null, archivedWorldEnrolled: false, resetReservedAt: now,
    leaseToken: null, leaseExpiresAt: null, lastActivityAt: null,
    creator: { owners: [{ userId: ownerA, role: 'OWNER' }], telegramChannel: { status: 'CONNECTED' } },
  };
  const baseIdentity = myAiTestChatIdentityFor(ownerA, 'creator_base', 1);
  const baseChat = { ...dueReset, id: 'base_chat', creatorId: 'creator_base', generation: 1, status: 'ACTIVE', erosUserId: baseIdentity.erosUserId,
    archivedErosUserId: null, archivedWorldEnrolled: false, resetReservedAt: null, lastActivityAt: null, archivedInstanceId: null };
  const futureRetry = { ...dueReset, id: 'future_retry', status: 'WORLD_SUSPEND_PENDING', lifecycleNextAttemptAt: new Date(now.getTime() + 60_000),
    archivedErosUserId: null, archivedWorldEnrolled: false, resetReservedAt: null };
  const db = lifecycleDb([...blocked, baseChat, futureRetry, dueReset]);
  let sessions = 0;
  const eros: any = { async sessions() { sessions++; return []; }, async archiveSessions() { sessions++; }, async eraseMyAiTestChatUser() {}, async startSession() { assert.fail('Cleanup must not start a session'); } };
  assert.equal(await suspendIdleMyAiTestChatsOnce(db, lifecycleEnv(), now, eros), 1);
  assert.equal(dueReset.status, 'START_PENDING');
  assert.equal(baseChat.status, 'ACTIVE');
  assert.equal(futureRetry.status, 'WORLD_SUSPEND_PENDING');
  assert.equal(sessions, 1, 'only the eligible Reset was reconciled; base-mode ACTIVE and future retry were excluded');
});

function lifecycleEnv(): NodeJS.ProcessEnv {
  return { EROS_ENABLED: 'true', EROS_WORLD_ENROLLMENT_REQUIRED: 'true', GPOINT_MY_AI_TEST_CHAT_WORLD_IDLE_TTL_HOURS: '24' };
}

function lifecycleDb(rows: any[]) {
  const archives: any[] = [];
  for (const row of rows) {
    row.lifecycleAttempts ??= 0;
    row.lifecycleNextAttemptAt ??= null;
    row.lifecycleLastErrorCode ??= null;
  }
  const matchesAnd = (row: any, conditions: any[] = []) => conditions.every((condition) =>
    !condition.OR || condition.OR.some((entry: any) => Object.entries(entry).every(([field, expected]) => {
      const actual = row[field];
      if (expected === null) return actual === null || actual === undefined;
      if (expected && typeof expected === 'object' && 'lte' in expected) return (actual === null || actual === undefined) || actual <= (expected as any).lte;
      return actual === expected;
    })));
  const myAiTestChat = {
      async findUnique({ where }: any) { return rows.find((item) => item.id === where.id) ?? null; },
      async findMany({ where }: any) {
        if (where.id?.in) return where.id.in.map((id: string) => rows.find((item) => item.id === id)).filter(Boolean);
        return rows.filter((item) => where.status.in.includes(item.status) && matchesAnd(item, where.AND));
      },
      async updateMany({ where, data }: any) {
        const row = rows.find((item) => item.id === where.id && item.generation === where.generation && item.status === where.status &&
          (where.leaseToken === undefined || item.leaseToken === where.leaseToken) &&
          matchesAnd(item, where.AND));
        if (!row) return { count: 0 };
        for (const [key, value] of Object.entries(data)) {
          if (key === 'lifecycleAttempts' && typeof value === 'object' && value !== null && 'increment' in value) row[key] += (value as any).increment;
          else row[key] = value;
        }
        return { count: 1 };
      },
    };
  const myAiTestChatArchive = {
    async upsert({ create, update, where }: any) {
      const key = where.ownerUserId_creatorId_generation;
      const existing = archives.find((archive) => archive.ownerUserId === key.ownerUserId && archive.creatorId === key.creatorId && archive.generation === key.generation);
      if (existing) Object.assign(existing, update);
      else archives.push(create);
      return existing ?? create;
    },
  };
  return {
    archives,
    myAiTestChat,
    myAiTestChatArchive,
    async $queryRaw<T>(strings: TemplateStringsArray, ...values: any[]): Promise<T> {
      const [dueAt, leaseAt, featureDisabled, cutoff] = values;
      const due = rows.filter((row) => {
        const statusPending = ['RESET_PENDING', 'ERASURE_PENDING', 'WORLD_SUSPEND_PENDING'].includes(row.status);
        const worldCandidate = row.status === 'ACTIVE' && row.lastActivityAt && (
          featureDisabled || row.lastActivityAt <= cutoff || row.creator.telegramChannel?.status !== 'CONNECTED' ||
          !row.creator.owners.some((owner: any) => owner.userId === row.ownerUserId && owner.role === 'OWNER'));
        return (row.lifecycleNextAttemptAt == null || row.lifecycleNextAttemptAt <= dueAt) &&
          (row.leaseExpiresAt == null || row.leaseExpiresAt <= leaseAt) && (statusPending || worldCandidate);
      }).sort((a, b) => {
        const rank = (row: any) => ['ERASURE_PENDING', 'RESET_PENDING', 'WORLD_SUSPEND_PENDING'].indexOf(row.status);
        const ar = rank(a) < 0 ? 3 : rank(a), br = rank(b) < 0 ? 3 : rank(b);
        return ar - br || a.id.localeCompare(b.id);
      }).slice(0, 100).map((row) => ({ id: row.id }));
      return due as T;
    },
    async $transaction<T>(callback: (tx: any) => Promise<T>): Promise<T> {
      return callback({ myAiTestChat, myAiTestChatArchive,
        $queryRaw: async () => [],
        $queryRawUnsafe: async () => [],
      });
    },
  };
}
