import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { createSession } from '../src/session.js';
import { PersonalizedReelsController } from '../src/reels-discovery.js';

const database = new URL(process.env.DATABASE_URL ?? 'invalid:');
const local = ['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname);
const ci = process.env.CI === 'true' && database.hostname === '127.0.0.1' &&
  database.pathname === '/gpoint' && database.username === 'gpoint' && database.password === 'gpoint_dev_only';
if (process.env.NODE_ENV !== 'test' || !local || (!database.pathname.endsWith('_test') && !ci)) {
  throw new Error('Disposable loopback test database required');
}

const db = new PrismaClient();
const controller = new PersonalizedReelsController();
const stamp = randomUUID();
let userId = '', creatorId = '', blockedId = '', testCreatorId = '';
let ids: string[] = [];
let headers: Record<string, string>;
before(async () => {
  const user = await db.user.create({ data: { telegramUserId: BigInt(Date.now()) } });
  userId = user.id;
  headers = { authorization: 'Bearer ' + createSession(userId) };
  const makeCreator = (suffix: string, isTestPersona = false) => db.creator.create({
    data: { slug: 'reel-' + suffix + '-' + stamp, displayName: 'Fixture',
      profile: { create: { status: 'APPROVED', isTestPersona } } },
  });
  const creator = await makeCreator('public'); creatorId = creator.id;
  blockedId = (await makeCreator('blocked')).id;
  testCreatorId = (await makeCreator('test', true)).id;
  const makePost = async (owner: string, index: number, status = 'PUBLISHED') => {
    const media = await db.mediaAsset.create({ data: { creatorId: owner, kind: 'VIDEO', storageProvider: 'fixture',
      storageKey: stamp + '-' + index, mimeType: 'video/webm', fileSize: 10, status: 'READY' } });
    return db.post.create({ data: { creatorId: owner, type: 'VIDEO', isReel: true, status,
      publishedAt: new Date(4102444800000 + index * 1000), media: { create: { mediaAssetId: media.id, sortOrder: 0 } } } });
  };
  for (let i = 0; i < 14; i++) ids.push((await makePost(creatorId, i)).id);
  await makePost(creatorId, 20, 'HIDDEN');
  await makePost(blockedId, 21);
  await makePost(testCreatorId, 22);
  await db.postLike.create({ data: { userId, postId: ids[13] } });
  await db.postComment.create({ data: { userId, postId: ids[13], text: 'Visible' } });
  await db.postComment.create({ data: { userId, postId: ids[13], text: 'Hidden', status: 'HIDDEN' } });
  await db.userPreference.create({ data: { userId, preferenceType: 'DO_NOT_RECOMMEND_CREATOR', entityType: 'CREATOR', entityId: blockedId } });
  await db.userPreference.create({ data: { userId, preferenceType: 'NOT_INTERESTED', entityType: 'REEL', entityId: ids[0] } });
});
after(async () => {
  const creators = [creatorId, blockedId, testCreatorId].filter(Boolean);
  if (creators.length) {
    const posts = await db.post.findMany({ where: { creatorId: { in: creators } }, select: { id: true } });
    const postIds = posts.map(p => p.id);
    await db.postComment.deleteMany({ where: { postId: { in: postIds } } });
    await db.postLike.deleteMany({ where: { postId: { in: postIds } } });
    await db.postMedia.deleteMany({ where: { postId: { in: postIds } } });
    await db.post.deleteMany({ where: { id: { in: postIds } } });
    await db.mediaAsset.deleteMany({ where: { creatorId: { in: creators } } });
    await db.creatorProfile.deleteMany({ where: { creatorId: { in: creators } } });
    await db.creator.deleteMany({ where: { id: { in: creators } } });
  }
  if (userId) {
    await db.userPreference.deleteMany({ where: { userId } });
    await db.user.delete({ where: { id: userId } });
  }
  await db.$disconnect();
});
test('reels paginate public videos and return the viewer’s real counts and preferences', async () => {
  const first = await controller.get(headers);
  assert.equal(first.items.length, 12);
  assert.ok(first.nextCursor);
  const next = await controller.get(headers, first.nextCursor!);
  const all = [...first.items, ...next.items].filter(p => p.creator.id === creatorId);
  assert.equal(all.length, 13);
  assert.equal(new Set(all.map(p => p.id)).size, 13);
  assert.ok(all.every(p => p.isReel && p.media[0]?.kind === 'VIDEO'));
  assert.ok(![...first.items, ...next.items].some(p => p.creator.id === blockedId || p.creator.id === testCreatorId));
  assert.ok(!all.some(p => p.id === ids[0]));
  const liked = all.find(p => p.id === ids[13])!;
  assert.equal(liked.likedByMe, true);
  assert.equal(liked.likesCount, 1);
  assert.equal(liked.commentsCount, 1);
  const guest = await controller.get({});
  assert.ok(guest.items.every(p => !p.likedByMe && p.creator.id !== testCreatorId));
});
