import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../src/session.js';

const rows: any[] = [];
const preferences: any[] = [];
let query: any;
const db = {
  userPreference: { findMany: async () => preferences },
  post: { findMany: async (args: any) => { query = args; return rows; } },
  productEvent: { findMany: async () => [] },
  mediaAsset: { findMany: async () => [] },
  telegramChannel: { findMany: async () => [] },
};
mock.module('@prisma/client', { namedExports: { Prisma: {}, PrismaClient: class { constructor() { return db; } } } });
const { PersonalizedReelsController } = await import('../src/reels-discovery.js');
const controller = new PersonalizedReelsController();
const headers = { authorization: 'Bearer ' + createSession('fixture-user') };

function reel(id: string) {
  return { id, creatorId: 'creator', type: 'VIDEO', publishedAt: new Date(1700000000000),
    creator: { id: 'creator', slug: 'creator', displayName: 'Creator', profile: {}, vipOffers: [] },
    media: [{ media: { id: 'video-' + id, kind: 'VIDEO', creatorId: 'creator', status: 'READY' } }],
    likes: [{ userId: 'fixture-user' }], _count: { likes: 7, comments: 3 } };
}

test('reels return viewer-specific engagement and only public ready videos', async () => {
  rows.splice(0, rows.length, reel('one'));
  preferences.splice(0, preferences.length,
    { preferenceType: 'NOT_INTERESTED', entityType: 'REEL', entityId: 'hidden' },
    { preferenceType: 'DO_NOT_RECOMMEND_CREATOR', entityType: 'CREATOR', entityId: 'blocked' });
  const result = await controller.get(headers);
  assert.equal(result.items[0].isReel, true);
  assert.equal(result.items[0].likedByMe, true);
  assert.equal(result.items[0].likesCount, 7);
  assert.equal(result.items[0].commentsCount, 3);
  assert.deepEqual(query.include.likes.where, { userId: 'fixture-user' });
  assert.deepEqual(query.include._count.select.comments.where, { status: 'VISIBLE' });
  assert.deepEqual(query.where.creator.profile, { status: 'APPROVED', isTestPersona: false });
  assert.deepEqual(query.where.media.some.media, { kind: 'VIDEO', status: 'READY' });
  assert.deepEqual(query.where.id, { notIn: ['hidden'] });
  assert.deepEqual(query.where.creatorId, { notIn: ['blocked'] });
});

test('the extra pagination row is never consumed by ranking', async () => {
  rows.splice(0, rows.length, ...Array.from({ length: 13 }, (_, i) => reel('r' + String(i).padStart(2, '0'))));
  preferences.length = 0;
  const result = await controller.get(headers);
  assert.equal(result.items.length, 12);
  assert.equal(result.nextCursor, 'r11');
  assert.ok(!result.items.some(p => p.id === 'r12'));
});

test('anonymous viewers never receive another viewer’s likes or preferences', async () => {
  rows.splice(0, rows.length, [{ ...reel('one'), likes: [] }][0]);
  const result = await controller.get({});
  assert.equal(result.items[0].likedByMe, false);
  assert.deepEqual(query.include.likes.where, { userId: '' });
  assert.equal(query.where.id, undefined);
});
