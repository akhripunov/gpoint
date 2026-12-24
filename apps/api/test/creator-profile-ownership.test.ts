import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { viewerOwnsCreator } from '../src/creator-profile-ownership.js';

test('ownership is checked for the opened creator, including a viewer with multiple creators', async () => {
  const calls: unknown[] = [];
  const owners = new Set(['first-model:owner', 'second-model:owner']);
  const db = { creatorOwner: { findUnique: async (args: any) => {
    calls.push(args);
    const { creatorId, userId } = args.where.creatorId_userId;
    return owners.has(creatorId + ':' + userId) ? { id: 'ownership' } : null;
  } } };
  for (const [user, creator, expected] of [
    ['viewer', 'first-model', false], ['owner', 'other-model', false],
    ['owner', 'first-model', true], ['owner', 'second-model', true],
  ] as const) {
    assert.equal(await viewerOwnsCreator(db as never, user, creator), expected);
    assert.deepEqual(calls.at(-1), {
      where: { creatorId_userId: { creatorId: creator, userId: user } }, select: { id: true },
    });
  }
  assert.equal(await viewerOwnsCreator(db as never, null, 'first-model'), null);
  assert.equal(calls.length, 4);
  const failing = { creatorOwner: { findUnique: async () => { throw new Error('database unavailable'); } } };
  await assert.rejects(viewerOwnsCreator(failing as never, 'viewer', 'first-model'), /database unavailable/);
});

test('gift orders exclude every creator owned by the sender at the server boundary', async () => {
  const queries: unknown[] = [];
  mock.module('@prisma/client', { namedExports: { PrismaClient: class {
    creator = { findFirst: async (query: unknown) => { queries.push(query); return null; } };
  } } });
  mock.module('../src/telegram-stars.js', { namedExports: {
    authenticatedTelegramStarsTestUser: async () => ({ id: 'sender', telegramUserId: 42n }),
    telegramTestApi: async () => { throw new Error('Unexpected payment'); },
    TelegramStarsController: class {},
  } });
  const previous = { ...process.env };
  Object.assign(process.env, { NODE_ENV: 'test', DATABASE_URL: 'postgresql://test@127.0.0.1:55476/mock_test', GPOINT_TELEGRAM_STARS_TEST_MODE: 'true', GPOINT_TELEGRAM_STARS_TEST_USER_IDS: '42' });
  process.env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN = 'local-test-only';
  try {
    const { GiftsController } = await import('../src/gifts.js');
    await assert.rejects(new GiftsController().create({}, {
      requestId: '00000000-0000-4000-8000-000000000001',
      recipientCreatorId: 'second-model', giftId: 'rose', source: 'profile',
    }), /Recipient unavailable/);
    assert.deepEqual(queries, [{
      where: { id: 'second-model', profile: { status: 'APPROVED', isTestPersona: false },
        NOT: { owners: { some: { userId: 'sender' } } } },
      select: { id: true, displayName: true },
    }]);
  } finally {
    process.env = previous;
    mock.restoreAll();
  }
});
