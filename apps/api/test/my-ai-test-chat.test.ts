import assert from 'node:assert/strict';
import test from 'node:test';
import { erosIdentityFor, erosGenomeIdentityFor, erosGenomeCardFor } from '../src/eros-adapter.js';
import { myAiTestChatGenomeReady, matchesTestChatGeneration, myAiTestChatConfig, myAiTestChatIdentityFor, MyAiTestChatQuotaError, reserveMyAiTestChatResetCapacity, reserveMyAiTestChatTurn, settleMyAiTestChatTurn } from '../src/my-ai-test-chat.js';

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

test('test-chat configuration fails closed unless enabled, budgeted, and World policy is explicit', () => {
  for (const env of [
    {},
    { GPOINT_MY_AI_TEST_CHAT_ENABLED: 'false', GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT: '30', GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT: 'false' },
    { GPOINT_MY_AI_TEST_CHAT_ENABLED: 'true', GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT: '0', GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT: 'false' },
    { GPOINT_MY_AI_TEST_CHAT_ENABLED: 'true', GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT: 'many', GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT: 'false' },
    { GPOINT_MY_AI_TEST_CHAT_ENABLED: 'true', GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT: '30' },
    { GPOINT_MY_AI_TEST_CHAT_ENABLED: 'true', GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT: '30', GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT: 'false', EROS_ENABLED: 'false' },
  ]) {
    assert.equal(myAiTestChatConfig(env as NodeJS.ProcessEnv).enabled, false);
  }
  assert.deepEqual(myAiTestChatConfig({
    GPOINT_MY_AI_TEST_CHAT_ENABLED: 'true',
    GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT: '7',
    GPOINT_MY_AI_TEST_CHAT_TOTAL_DAILY_LIMIT: '10',
    GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT: 'false',
    EROS_ENABLED: 'true',
  }), { enabled: true, dailyLimit: 7, totalDailyLimit: 10, worldEnrollment: false });
  assert.deepEqual(myAiTestChatConfig({
    GPOINT_MY_AI_TEST_CHAT_ENABLED: 'true',
    GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT: '7',
    GPOINT_MY_AI_TEST_CHAT_TOTAL_DAILY_LIMIT: '10',
    GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT: 'true',
    EROS_ENABLED: 'true',
  }), { enabled: false, dailyLimit: 7, totalDailyLimit: 10, worldEnrollment: true });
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

test('daily Reset limit counts archived generations and in-flight resets under the owner lock', async () => {
  const day = new Date('2026-12-12T10:00:00.000Z');
  const archives = [
    { ownerUserId: ownerA, archivedAt: new Date('2026-12-12T01:00:00.000Z') },
    { ownerUserId: ownerB, archivedAt: new Date('2026-12-12T02:00:00.000Z') },
  ];
  const mappings = [{ ownerUserId: ownerA, status: 'RESET_PENDING' }];
  let lockQuery = '';
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => { lockQuery = `${strings.join('?')}:${values.join(',')}`; return []; },
    myAiTestChatArchive: { count: async ({ where }: any) => archives.filter(row => row.ownerUserId === where.ownerUserId && row.archivedAt >= where.archivedAt.gte).length },
    myAiTestChat: { count: async ({ where }: any) => mappings.filter(row => row.ownerUserId === where.ownerUserId && row.status === where.status).length },
  };
  await assert.rejects(reserveMyAiTestChatResetCapacity(tx, ownerA, day, 2), (error: any) => error?.getStatus?.() === 429 && error?.getResponse?.().code === 'MY_AI_TEST_CHAT_RESET_LIMIT');
  assert.match(lockQuery, /my-ai-test-chat-reset-owner:user_owner_a/);
  await reserveMyAiTestChatResetCapacity(tx, ownerA, day, 3);
});
