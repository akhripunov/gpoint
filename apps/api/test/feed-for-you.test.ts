import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../src/session.js';

// Exercise the real feed controller while replacing the database boundary.
const rows: any[] = [];
const preferences: any[] = [];
const db = {
  post: { findMany: async ({ where }: any) => rows.filter(p =>
    p.status === where.status && (where.isReel === undefined || p.isReel === where.isReel)
      && p.creator.profile.status === where.creator.profile.status
      && (where.creator.profile.isTestPersona === undefined || p.creator.profile.isTestPersona === where.creator.profile.isTestPersona)
  ).sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime()).slice(0, 100) },
  userPreference: { findMany: async () => preferences },
};
mock.module('@prisma/client', { namedExports: { PrismaClient: class { constructor() { return db; } } } });
mock.module('../src/feed-page.js', { namedExports: { encodeFeedPosition: (row: any) => row.id, selectFeedPage: async (_db: unknown, _rank: string[], blocked: string[], hidden: string[], cursor?: string) => {
  const eligible = rows.filter(p => p.status === 'PUBLISHED' && p.creator.profile.status === 'APPROVED' && !p.creator.profile.isTestPersona && !blocked.includes(p.creatorId) && !hidden.includes(p.id))
    .sort((a,b) => b.publishedAt.getTime()-a.publishedAt.getTime() || b.id.localeCompare(a.id));
  const start = cursor ? eligible.findIndex(p => p.id === cursor) + 1 : 0;
  return eligible.slice(start,start+13).map(p => ({id:p.id,sort_time:p.publishedAt,rank_pos:999}));
} } });
mock.module('../src/explore.js', { namedExports: { queryForYou: async () => ({ items: [] }) } });
mock.module('../src/telegram-channel-avatars.js', { namedExports: { connectedTelegramChannelAvatarUrls: async () => new Map() } });
const { FeedController } = await import('../src/feed.js');
const controller = new FeedController();
const headers = { authorization: `Bearer ${createSession('fixture-user')}` };
function post(id: string, isReel: boolean, n: number, status = 'PUBLISHED', profileStatus = 'APPROVED') {
  return { id, isReel, status, type: isReel ? 'VIDEO' : 'IMAGE', publishedAt: new Date(1700000000000 + n * 1000),
    creatorId: 'creator', creator: { id: 'creator', slug: 'creator', displayName: 'Creator', profile: { status: profileStatus, isTestPersona: false } },
    media: [{ media: { id: `media-${id}`, kind: isReel ? 'VIDEO' : 'IMAGE' } }], _count: { likes: 0, comments: 0 } };
}

test('For You includes published video Reels alongside photos and excludes non-public posts', async () => {
  rows.splice(0, rows.length, post('photo', false, 1), post('reel', true, 2),
    post('hidden', true, 3, 'HIDDEN'), post('pending', true, 4, 'PENDING_MODERATION'), post('unapproved', true, 5, 'PUBLISHED', 'PENDING'));
  preferences.length = 0;
  const result = await controller.forYou(headers);
  assert.deepEqual(result.items.map(p => p.id), ['reel', 'photo']);
  assert.equal(result.items[0].isReel, true);
  assert.equal(result.items[0].media[0].kind, 'VIDEO');
});

test('For You respects both post and reel hiding and creator preferences', async () => {
  rows.splice(0, rows.length, post('visible', true, 1), post('hidden-reel', true, 2), post('hidden-post', false, 3), post('blocked-creator', true, 4));
  rows[3].creator.id = 'blocked'; rows[3].creatorId = 'blocked';
  preferences.splice(0, preferences.length,
    { preferenceType: 'NOT_INTERESTED', entityType: 'REEL', entityId: 'hidden-reel' },
    { preferenceType: 'NOT_INTERESTED', entityType: 'POST', entityId: 'hidden-post' },
    { preferenceType: 'DO_NOT_RECOMMEND_CREATOR', entityType: 'CREATOR', entityId: 'blocked' });
  const result = await controller.forYou(headers);
  assert.deepEqual(result.items.map(p => p.id), ['visible']);
});

test('For You pagination does not skip the first item of the next page', async () => {
  preferences.length = 0;
  rows.splice(0, rows.length, ...Array.from({ length: 14 }, (_, i) => post(`item-${i}`, i % 2 === 0, i)));
  const first = await controller.forYou(headers);
  assert.equal(first.items.length, 12);
  assert.ok(first.nextCursor);
  const second = await controller.forYou(headers, first.nextCursor!);
  assert.deepEqual([...first.items, ...second.items].map(p => p.id), Array.from({ length: 14 }, (_, i) => `item-${13 - i}`));
  assert.equal(second.nextCursor, null);
});

test('video in the main feed uses the original media endpoint even when image optimization is enabled', async () => {
  const keys = ['IMGPROXY_ENABLED', 'IMGPROXY_URL', 'IMGPROXY_SOURCE_BASE_URL', 'IMGPROXY_KEY', 'IMGPROXY_SALT'] as const;
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  Object.assign(process.env, { IMGPROXY_ENABLED: 'true', IMGPROXY_URL: 'https://images.example.test',
    IMGPROXY_SOURCE_BASE_URL: 'https://origin.example.test', IMGPROXY_KEY: 'aabb', IMGPROXY_SALT: 'ccdd' });
  try {
    rows.splice(0, rows.length, post('reel', true, 2), post('photo', false, 1));
    const result = await controller.forYou(headers);
    assert.equal(result.items[0].media[0].readUrl, '/media/assets/media-reel');
    assert.match(result.items[1].media[0].readUrl, /^https:\/\/images\.example\.test\//);
  } finally {
    for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; }
  }
});


test('For You does not expose approved test personas through Reels', async () => {
  const testReel = post('test-reel', true, 2);
  testReel.creator.profile.isTestPersona = true;
  rows.splice(0, rows.length, post('public', true, 1), testReel);
  preferences.length = 0;
  const result = await controller.forYou(headers);
  assert.deepEqual(result.items.map(p => p.id), ['public']);
});
