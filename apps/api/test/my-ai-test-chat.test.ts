import assert from 'node:assert/strict';
import test from 'node:test';
import { erosIdentityFor } from '../src/eros-adapter.js';
import { myAiTestChatConfig, myAiTestChatIdentityFor, MyAiTestChatQuotaError, reserveMyAiTestChatTurn, settleMyAiTestChatTurn } from '../src/my-ai-test-chat.js';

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
  }), { enabled: true, dailyLimit: 7, totalDailyLimit: 10, worldEnrollment: true });
});

function quotaDb() {
  const rows: Array<any> = [];
  let tail = Promise.resolve();
  const tx = {
    $queryRawUnsafe: async () => [],
    myAiTestChatTurn: {
      findUnique: async ({ where }: any) => rows.find((row) => row.creatorId === where.creatorId_usageDate_clientMessageId.creatorId &&
        row.usageDate.getTime() === where.creatorId_usageDate_clientMessageId.usageDate.getTime() &&
        row.clientMessageId === where.creatorId_usageDate_clientMessageId.clientMessageId) ?? null,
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
