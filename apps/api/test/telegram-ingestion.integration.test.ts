import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const url = (() => { try { return new URL(process.env.DATABASE_URL ?? ''); } catch { return null; } })();
if (process.env.NODE_ENV !== 'test' || !url || !['127.0.0.1','localhost','[::1]'].includes(url.hostname)
  || !(url.pathname.endsWith('_test') || (process.env.CI === 'true' && url.hostname === '127.0.0.1'
    && url.pathname === '/gpoint' && url.username === 'gpoint' && url.password === 'gpoint_dev_only')))
  throw Error('Disposable local test database required');

test('fixture channel post is idempotent and edited content updates one GPoint post', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gpoint-telegram-test-'));
  process.env.MEDIA_STORAGE_PROVIDER = 'local'; process.env.GPOINT_MEDIA_ROOT = root;
  process.env.GPOINT_SMART_IMPORT_ENABLED = 'false';
  const prisma = new PrismaClient();
  const stamp = Date.now().toString();
  const creator = await prisma.creator.create({ data: { displayName: `Telegram fixture ${stamp}`, slug: `telegram-fixture-${stamp}`, profile: { create: { status: 'APPROVED', bio: '', tagsJson: '[]' } } } });
  const channel = await prisma.telegramChannel.create({ data: { creatorId: creator.id, telegramChatId: `-${stamp}`, title: 'Fixture', status: 'CONNECTED', importMode: 'AUTO' } });
  try {
    const { TelegramIngestionService } = await import('../src/telegram-ingestion.js');
    const service = new TelegramIngestionService();
    const first = await service.ingest({ channel_post: { chat: { id: channel.telegramChatId }, message_id: 77, date: 1700000000, caption: 'Обычный текст\nБольше фото: @source https://t.me/source', photo: [{}], mediaBytesBase64: Buffer.from('fixture-image').toString('base64'), mediaMimeType: 'image/png' } });
    const duplicate = await service.ingest({ channel_post: { chat: { id: channel.telegramChatId }, message_id: 77, date: 1700000000, caption: 'Обычный текст\nБольше фото: @source https://t.me/source' } });
    const edited = await service.ingest({ edited_channel_post: { chat: { id: channel.telegramChatId }, message_id: 77, edit_date: 1700000100, caption: 'Изменённый текст\n#nogpoint' } });
    assert.equal(first.status, 'CREATED'); assert.equal(duplicate.status, 'DUPLICATE'); assert.equal(edited.status, 'UPDATED');
    const posts = await prisma.post.findMany({ where: { telegramChannelId: channel.id } });
    assert.equal(posts.length, 1); assert.equal(posts[0].caption, 'Изменённый текст'); assert.equal(posts[0].sourceText, 'Изменённый текст\n#nogpoint');
    assert.equal(await prisma.postMedia.count({ where: { postId: posts[0].id } }), 1);
    assert.equal(await prisma.mediaAsset.count({ where: { creatorId: creator.id, status: 'READY' } }), 1);
    assert.equal(await prisma.postTranslation.count({ where: { postId: posts[0].id } }), 0);
    await prisma.telegramChannel.update({ where: { id: channel.id }, data: { importMode: 'HASHTAG', importHashtag: 'gpoint', importPaused: true } });
    const paused = await service.ingest({ channel_post: { chat: { id: channel.telegramChatId }, message_id: 78, date: 1700000200, caption: 'This matches #gpoint but import is paused' } });
    assert.deepEqual(paused, { status: 'IGNORED', reason: 'import-paused' });
    assert.equal(await prisma.post.count({ where: { telegramChannelId: channel.id } }), 1);
    // A different Telegram channel can have the same message ID. Preserve both media objects.
    const oldAsset = await prisma.mediaAsset.findFirstOrThrow({ where: { creatorId: creator.id, status: 'READY' } });
    const nextChatId = `-100${stamp}`;
    await prisma.telegramChannel.update({ where: { id: channel.id }, data: { telegramChatId: nextChatId, importPaused: false, importMode: 'AUTO' } });
    const switched = await service.ingest({ channel_post: { chat: { id: nextChatId }, message_id: 77, caption: 'Different channel', photo: [{}], mediaBytesBase64: Buffer.from('second-fixture-image').toString('base64'), mediaMimeType: 'image/png' } });
    assert.equal(switched.status, 'CREATED');
    const newAsset = await prisma.mediaAsset.findFirstOrThrow({ where: { creatorId: creator.id, id: { not: oldAsset.id } } });
    assert.notEqual(newAsset.storageKey, oldAsset.storageKey);
    const { mediaStorageFromEnv } = await import('../src/media-storage.js');
    const storage = mediaStorageFromEnv();
    assert.equal((await storage.readBytes(oldAsset.storageKey)).toString(), 'fixture-image');
    assert.equal((await storage.readBytes(newAsset.storageKey)).toString(), 'second-fixture-image');
    assert.equal(await prisma.post.count({ where: { telegramChannelId: channel.id } }), 2);
    const switchedPost = await prisma.post.findFirstOrThrow({ where: { telegramChannelId: channel.id, telegramSourceChatId: nextChatId } });
    await prisma.post.update({ where: { id: switchedPost.id }, data: { status: 'PUBLISHED', publishedAt: new Date() } });
    const failedEdit = await service.ingest({ edited_channel_post: { chat: { id: nextChatId }, message_id: 77,
      edit_date: 1700000300, caption: 'Changed', photo: [{}], mediaDownloadFailed: true } });
    assert.equal(failedEdit.status, 'FAILED');
    assert.equal((await prisma.post.findUniqueOrThrow({ where: { id: switchedPost.id } })).status, 'HIDDEN');
    assert.equal((await storage.readBytes(newAsset.storageKey)).toString(), 'second-fixture-image');
    const changed = await service.ingest({ edited_channel_post: { chat: { id: nextChatId }, message_id: 77,
      edit_date: 1700000300, caption: 'Changed', photo: [{}], mediaBytesBase64: Buffer.from('new-image').toString('base64'), mediaMimeType: 'image/png' } });
    assert.equal(changed.status, 'UPDATED');
    const replacement = await prisma.postMedia.findFirstOrThrow({ where: { postId: switchedPost.id }, include: { media: true } });
    assert.notEqual(replacement.media.storageKey, newAsset.storageKey);
    assert.equal((await storage.readBytes(replacement.media.storageKey)).toString(), 'new-image');
    assert.equal((await prisma.post.findUniqueOrThrow({ where: { id: switchedPost.id } })).status, 'PENDING_MODERATION');
  } finally {
    await prisma.postTranslation.deleteMany({ where: { post: { telegramChannelId: channel.id } } });
    const importedPosts = await prisma.post.findMany({ where: { telegramChannelId: channel.id }, select: { id: true } });
    const importedMedia = await prisma.postMedia.findMany({ where: { postId: { in: importedPosts.map(({ id }) => id) } }, select: { mediaAssetId: true } });
    await prisma.postMedia.deleteMany({ where: { postId: { in: importedPosts.map(({ id }) => id) } } });
    await prisma.post.deleteMany({ where: { telegramChannelId: channel.id } });
    await prisma.mediaAsset.deleteMany({ where: { creatorId: creator.id } });
    await prisma.telegramChannel.delete({ where: { id: channel.id } });
    await prisma.creatorProfile.delete({ where: { creatorId: creator.id } });
    await prisma.creator.delete({ where: { id: creator.id } });
    await prisma.$disconnect();
    await rm(root, { recursive: true, force: true });
  }
});
