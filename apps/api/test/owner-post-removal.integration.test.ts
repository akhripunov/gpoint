import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { OwnerPostRemovalController, lockPost, ownerRemovedPost } from '../src/owner-post-removal.js';
import { createSession } from '../src/session.js';
import { publicPost } from '../src/web-showcase.js';

const url = (() => { try { return new URL(process.env.DATABASE_URL ?? ''); } catch { return null; } })();
const permitted = process.env.NODE_ENV === 'test' && !!url && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  && (url.pathname.endsWith('_test') || (process.env.CI === 'true' && url.hostname === '127.0.0.1'
    && url.pathname === '/gpoint' && url.username === 'gpoint' && url.password === 'gpoint_dev_only'));

test('owner removal hides the post everywhere and records a durable, idempotent tombstone', { skip: !permitted }, async () => {
  const db = new PrismaClient(), old = process.env.GPOINT_CODEX_OWNER_USER_IDS, tag = randomUUID();
  let postId = '', creatorId = '', userId = '';
  try {
    const user = await db.user.create({ data: { telegramUserId: BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random()*1000)) } });
    userId = user.id;
    process.env.GPOINT_CODEX_OWNER_USER_IDS = userId;
    const creator = await db.creator.create({ data: { slug: 'remove-test-' + tag, displayName: 'Fixture', profile: { create: { status: 'APPROVED' } } } });
    creatorId = creator.id;
    const post = await db.post.create({ data: { creatorId, type: 'TEXT', status: 'PUBLISHED', publishedAt: new Date() } });
    postId = post.id;
    const controller = new OwnerPostRemovalController(), headers = { authorization: 'Bearer ' + createSession(userId) };
    assert.ok(await db.post.findFirst({ where: { ...publicPost, id: postId } }));
    await Promise.all([controller.remove(headers, postId), controller.remove(headers, postId)]);
    assert.equal(await db.post.findFirst({ where: { ...publicPost, id: postId } }), null);
    assert.equal(await db.post.findFirst({ where: { id: postId, status: 'PUBLISHED' } }), null);
    assert.equal(await db.moderationAction.count({ where: { targetType: 'POST', targetId: postId, action: 'OWNER_REMOVE' } }), 1);
    await db.$transaction(async tx => {
      await lockPost(tx, postId);
      assert.equal(await ownerRemovedPost(tx, postId), true);
    });
  } finally {
    if (old === undefined) delete process.env.GPOINT_CODEX_OWNER_USER_IDS; else process.env.GPOINT_CODEX_OWNER_USER_IDS = old;
    if (postId) { await db.moderationAction.deleteMany({ where: { targetType: 'POST', targetId: postId } }); await db.post.deleteMany({ where: { id: postId } }); }
    if (creatorId) { await db.creatorProfile.deleteMany({ where: { creatorId } }); await db.creator.deleteMany({ where: { id: creatorId } }); }
    if (userId) await db.user.deleteMany({ where: { id: userId } });
    await db.$disconnect();
  }
});

test('edited Telegram posts removed by owner are not queued for reimport', { skip: !permitted }, async () => {
  const { enqueueSmartImport } = await import('../src/smart-import-queue.js');
  const db = new PrismaClient(), old = process.env.GPOINT_CODEX_OWNER_USER_IDS, tag = randomUUID();
  let userId = '', creatorId = '', channelId = '', postId = '';
  try {
    const user = await db.user.create({ data: { telegramUserId: BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random()*1000)) } });
    userId = user.id;
    process.env.GPOINT_CODEX_OWNER_USER_IDS = userId;
    const creator = await db.creator.create({ data: { slug: 'remove-import-' + tag, displayName: 'Fixture' } });
    creatorId = creator.id;
    const channel = await db.telegramChannel.create({ data: { creatorId, telegramChatId: '-' + tag, status: 'CONNECTED', connectedAt: new Date() } });
    channelId = channel.id;
    const post = await db.post.create({ data: { creatorId, type: 'IMAGE', source: 'TELEGRAM_CHANNEL', status: 'PUBLISHED',
      telegramChannelId: channelId, telegramSourceChatId: channel.telegramChatId, telegramMessageId: 7, telegramMediaGroupId: 'album' } });
    postId = post.id;
    await new OwnerPostRemovalController().remove({ authorization: 'Bearer ' + createSession(userId) }, postId);
    for (const group of [undefined, 'album']) {
      const result = await enqueueSmartImport(db, { chat: { id: channel.telegramChatId! }, message_id: group ? 8 : 7,
        media_group_id: group, edit_date: 123, photo: [{ file_id: 'fixture' }] }, true);
      assert.equal(result.status, 'IGNORED');
    }
    assert.equal(await db.smartImportJob.count({ where: { channelId } }), 0);
    assert.equal((await db.post.findUniqueOrThrow({ where: { id: postId } })).status, 'HIDDEN');
  } finally {
    if (old === undefined) delete process.env.GPOINT_CODEX_OWNER_USER_IDS; else process.env.GPOINT_CODEX_OWNER_USER_IDS = old;
    if (postId) { await db.moderationAction.deleteMany({ where: { targetType: 'POST', targetId: postId } }); await db.post.deleteMany({ where: { id: postId } }); }
    if (channelId) await db.telegramChannel.deleteMany({ where: { id: channelId } });
    if (creatorId) await db.creator.deleteMany({ where: { id: creatorId } });
    if (userId) await db.user.deleteMany({ where: { id: userId } });
    await db.$disconnect();
  }
});
