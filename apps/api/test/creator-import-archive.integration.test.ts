import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { createSession } from '../src/session.js';
import * as content from '../src/creator-imported-content.js';

const url = (() => { try { return new URL(process.env.DATABASE_URL ?? ''); } catch { return null; } })();
const permitted = process.env.NODE_ENV === 'test' && !!url && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  && (url.pathname.endsWith('_test') || (process.env.CI === 'true' && url.hostname === '127.0.0.1'
    && url.pathname === '/gpoint' && url.username === 'gpoint' && url.password === 'gpoint_dev_only'));

test('dismiss archives only owned failed sources, preserves audit and leaves published and new imports intact', { skip: !permitted }, async () => {
  const db = new PrismaClient();
  const stamp = randomUUID();
  const user = await db.user.create({ data: { telegramUserId: BigInt(String(Date.now()) + '71') } });
  const other = await db.user.create({ data: { telegramUserId: BigInt(String(Date.now()) + '72') } });
  const creator = await db.creator.create({ data: { displayName: 'Fixture', slug: 'archive-' + stamp,
    profile: { create: { status: 'APPROVED' } }, owners: { create: { userId: user.id } } } });
  const otherCreator = await db.creator.create({ data: { displayName: 'Other', slug: 'other-' + stamp,
    profile: { create: { status: 'APPROVED' } }, owners: { create: { userId: other.id } } } });
  const channel = await db.telegramChannel.create({ data: { creatorId: creator.id, telegramChatId: '-' + stamp,
    status: 'CONNECTED', connectedAt: new Date() } });
  const job = async (messageId: number, state: string, version: string, groupId: string | null = null) =>
    db.smartImportJob.create({ data: { channelId: channel.id, chatId: channel.telegramChatId!, messageId, state, version,
      groupId, reason: 'processing-unavailable', payload: { message_id: messageId },
      usage: { ledger: true, attempted: true }, result: { connectedAt: channel.connectedAt!.toISOString() } } });
  const archive = (content as any).archiveImportedContentForSession;
  try {
    assert.equal(typeof archive, 'function', 'archive endpoint must exist');
    const failed = await job(1, 'REVIEW', 'v1');
    const event = await db.productEvent.create({ data: { eventType: 'SMART_IMPORT_AI_COST', entityType: 'SMART_IMPORT_JOB',
      entityId: failed.id, metadataJson: { state: 'RESERVED', reserved: .05 } } });
    const successful = await job(2, 'DONE', 'v2');
    const post = await db.post.create({ data: { creatorId: creator.id, source: 'TELEGRAM_CHANNEL', type: 'IMAGE',
      status: 'PUBLISHED', telegramChannelId: channel.id, telegramSourceChatId: channel.telegramChatId,
      telegramMessageId: 2, publishedAt: new Date() } });
    const active = await job(3, 'QUEUED', 'v3');
    const albumA = await job(4, 'REVIEW', 'v4', 'album');
    const albumB = await job(5, 'SKIPPED', 'v5', 'album');
    const pending = await job(7, 'REVIEW', 'v7');
    const hidden = await job(8, 'REVIEW', 'v8');
    for (const [messageId, status] of [[7, 'PENDING_MODERATION'], [8, 'HIDDEN']] as const) {
      await db.post.create({ data: { creatorId: creator.id, source: 'TELEGRAM_CHANNEL', type: 'IMAGE',
        status, telegramChannelId: channel.id, telegramSourceChatId: channel.telegramChatId, telegramMessageId: messageId } });
    }
    await assert.rejects(archive(undefined, failed.id, db), UnauthorizedException);
    await assert.rejects(archive(createSession(other.id), failed.id, db), NotFoundException);
    await assert.rejects(archive(createSession(user.id), successful.id, db), BadRequestException);
    await assert.rejects(archive(createSession(user.id), active.id, db), BadRequestException);
    await assert.rejects(archive(createSession(user.id), pending.id, db), BadRequestException);
    await assert.rejects(archive(createSession(user.id), hidden.id, db), BadRequestException);
    const before = await content.creatorImportedContentForSession(createSession(user.id), { filter: 'ALL' }, db);
    assert.ok(before.items.some(i => i.dismissJobId === failed.id));
    assert.ok(!before.items.some(i => i.dismissJobId === pending.id || i.dismissJobId === hidden.id));
    const previousConnection = await db.smartImportJob.create({ data: { channelId: channel.id, chatId: channel.telegramChatId!,
      messageId: 9, state: 'REVIEW', version: 'previous', payload: {}, result: { connectedAt: '2020-01-01T00:00:00.000Z' } } });
    await assert.rejects(archive(createSession(user.id), previousConnection.id, db), NotFoundException);
    const afterReconnect = await content.creatorImportedContentForSession(createSession(user.id), { filter: 'ALL' }, db);
    assert.ok(!afterReconnect.items.some(i => i.dismissJobId === previousConnection.id));
    await archive(createSession(user.id), failed.id, db);
    await archive(createSession(user.id), failed.id, db);
    const after = await content.creatorImportedContentForSession(createSession(user.id), { filter: 'ALL' }, db);
    assert.equal(after.stats.attention, afterReconnect.stats.attention - 1);
    assert.ok(!after.items.some(i => i.dismissJobId === failed.id));
    assert.ok(after.items.some(i => i.postId === post.id));
    assert.equal((await db.smartImportJob.findUniqueOrThrow({ where: { id: failed.id } })).reason, 'processing-unavailable');
    assert.deepEqual((await db.productEvent.findUniqueOrThrow({ where: { id: event.id } })).metadataJson, { state: 'RESERVED', reserved: .05 });
    await archive(createSession(user.id), albumA.id, db);
    assert.ok((await db.smartImportJob.findUniqueOrThrow({ where: { id: albumB.id } })).archivedAt);
    const { enqueueSmartImport } = await import('../src/smart-import-queue.js');
    assert.equal((await enqueueSmartImport(db, { chat: { id: channel.telegramChatId! }, message_id: 1, caption: 'edit',
      edit_date: 42, photo: [{}] }, true)).status, 'IGNORED');
    assert.equal((await enqueueSmartImport(db, { chat: { id: channel.telegramChatId! }, message_id: 6, caption: 'new',
      photo: [{}] })).status, 'QUEUED');
    assert.equal((await db.post.findUniqueOrThrow({ where: { id: post.id } })).status, 'PUBLISHED');
  } finally {
    await db.productEvent.deleteMany({ where: { entityId: { in: (await db.smartImportJob.findMany({ where: { channelId: channel.id }, select: { id: true } })).map(j => j.id) } } });
    await db.post.deleteMany({ where: { telegramChannelId: channel.id } });
    await db.smartImportJob.deleteMany({ where: { channelId: channel.id } });
    await db.telegramChannel.delete({ where: { id: channel.id } });
    for (const c of [creator, otherCreator]) {
      await db.creatorOwner.deleteMany({ where: { creatorId: c.id } });
      await db.creatorProfile.deleteMany({ where: { creatorId: c.id } });
      await db.creator.delete({ where: { id: c.id } });
    }
    await db.user.deleteMany({ where: { id: { in: [user.id, other.id] } } });
    await db.$disconnect();
  }
});
