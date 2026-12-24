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
  const channel = await prisma.telegramChannel.create({ data: { creatorId: creator.id, telegramChatId: `-${stamp}`, title: 'Fixture', status: 'CONNECTED' } });
  try {
    const { TelegramIngestionService } = await import('../src/telegram-ingestion.js');
    const service = new TelegramIngestionService(undefined, {
      translate: async text => ({ text: 'Translated: ' + text, provider: 'fixture' }),
    });
    for (const publicationMode of ['MINI_APP_AND_WEB', 'MINI_APP_ONLY']) {
      await prisma.telegramChannel.update({ where: { id: channel.id }, data: { publicationMode } });
      for (const [i, content] of [{ text: 'Text only' }, { caption: 'Album without media', media_group_id: 'a' },
        { video_note: {}, text: 'Note' }, { document: { mime_type: 'application/pdf' } }].entries()) {
        const result = await service.ingest({ channel_post: { chat: { id: channel.telegramChatId }, message_id: 100 + i, ...content } });
        assert.equal(result.status, 'IGNORED');
      }
    }
    await prisma.telegramChannel.update({ where: { id: channel.id }, data: { publicationMode: 'MINI_APP_AND_WEB' } });
    const first = await service.ingest({ channel_post: { chat: { id: channel.telegramChatId }, message_id: 77, date: 1700000000, caption: 'Обычный текст\nБольше фото: @source https://t.me/source', photo: [{}], mediaBytesBase64: Buffer.from('fixture-image').toString('base64'), mediaMimeType: 'image/png' } });
    const created = await prisma.post.findFirstOrThrow({ where: { telegramChannelId: channel.id, telegramMessageId: 77 } });
    assert.equal(created.caption, 'Обычный текст');
    assert.equal((await prisma.postTranslation.findFirstOrThrow({ where: { postId: created.id } })).text, 'Translated: Обычный текст');
    const duplicate = await service.ingest({ channel_post: { chat: { id: channel.telegramChatId }, message_id: 77, date: 1700000000, caption: 'Обычный текст\nБольше фото: @source https://t.me/source', photo: [{}] } });
    const edited = await service.ingest({ edited_channel_post: { chat: { id: channel.telegramChatId }, message_id: 77, edit_date: 1700000100, caption: 'Изменённый текст\n#nogpoint' } });
    assert.equal(first.status, 'CREATED'); assert.equal(duplicate.status, 'DUPLICATE'); assert.equal(edited.status, 'UPDATED');
    const posts = await prisma.post.findMany({ where: { telegramChannelId: channel.id } });
    assert.equal(posts.length, 1); assert.equal(posts[0].caption, 'Изменённый текст'); assert.equal(posts[0].sourceText, 'Изменённый текст\n#nogpoint');
    assert.equal(await prisma.postMedia.count({ where: { postId: posts[0].id } }), 1);
    assert.equal(await prisma.mediaAsset.count({ where: { creatorId: creator.id, status: 'READY' } }), 1);
    assert.equal(await prisma.postTranslation.count({ where: { postId: posts[0].id } }), 0);
    await prisma.telegramChannel.update({ where: { id: channel.id }, data: { publicationMode: 'MINI_APP_ONLY', importPaused: true } });
    const paused = await service.ingest({ channel_post: { chat: { id: channel.telegramChatId }, message_id: 78, date: 1700000200, caption: 'This matches #gpoint but import is paused' } });
    assert.deepEqual(paused, { status: 'IGNORED', reason: 'import-paused' });
    assert.equal(await prisma.post.count({ where: { telegramChannelId: channel.id } }), 1);
    // A different Telegram channel can have the same message ID. Preserve both media objects.
    const oldAsset = await prisma.mediaAsset.findFirstOrThrow({ where: { creatorId: creator.id, status: 'READY' } });
    const nextChatId = `-100${stamp}`;
    await prisma.telegramChannel.update({ where: { id: channel.id }, data: { telegramChatId: nextChatId, importPaused: false } });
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
    assert.equal(switchedPost.telegramPublicationMode, 'MINI_APP_ONLY');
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

test('publication migration preserves paused and disconnected channels and manual review', async () => {
  const { readFile } = await import('node:fs/promises');
  const sql = await readFile(new URL('../../../packages/db/prisma/migrations/20261222110000_telegram_publication_mode/migration.sql', import.meta.url), 'utf8');
  const db = new PrismaClient();
  try {
    await db.$transaction(async tx => {
      await tx.$executeRawUnsafe('CREATE TEMP TABLE "TelegramChannel" ("id" text, "importMode" text, "importPaused" boolean, "status" text) ON COMMIT DROP');
      await tx.$executeRawUnsafe('CREATE TEMP TABLE "Post" ("id" text) ON COMMIT DROP');
      await tx.$executeRawUnsafe(`INSERT INTO "TelegramChannel" VALUES ('active','AUTO',false,'CONNECTED'),('paused','HASHTAG',true,'CONNECTED'),('off','MANUAL',true,'DISCONNECTED')`);
      const statements = sql.replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
      for (const statement of statements) await tx.$executeRawUnsafe(statement);
      const rows = await tx.$queryRawUnsafe<Array<{ id: string; publicationMode: string; importPaused: boolean; status: string; importRequiresReview: boolean }>>(
        'SELECT * FROM "TelegramChannel" ORDER BY "id"');
      assert.deepEqual(rows.map(({ id, publicationMode, importPaused, status, importRequiresReview }) =>
        [id, publicationMode, importPaused, status, importRequiresReview]), [
        ['active', 'MINI_APP_AND_WEB', false, 'CONNECTED', false],
        ['off', 'MINI_APP_AND_WEB', true, 'DISCONNECTED', true],
        ['paused', 'MINI_APP_AND_WEB', true, 'CONNECTED', false],
      ]);
    });
  } finally { await db.$disconnect(); }
});

test('media-only migration hides historical published text imports and preserves other posts', async () => {
  const { readFile } = await import('node:fs/promises');
  const sql = await readFile(new URL('../../../packages/db/prisma/migrations/20261222120000_hide_telegram_text_only/migration.sql', import.meta.url), 'utf8');
  const db = new PrismaClient();
  try {
    await db.$transaction(async tx => {
      await tx.$executeRawUnsafe('CREATE TEMP TABLE "Post" ("id" text, "source" text, "status" text, "ingestStatus" text, "updatedAt" timestamp) ON COMMIT DROP');
      await tx.$executeRawUnsafe('CREATE TEMP TABLE "PostMedia" ("postId" text, "mediaAssetId" text) ON COMMIT DROP');
      await tx.$executeRawUnsafe('CREATE TEMP TABLE "MediaAsset" ("id" text, "kind" text, "status" text) ON COMMIT DROP');
      await tx.$executeRawUnsafe(`INSERT INTO "Post" ("id","source","status") VALUES
        ('text','TELEGRAM_CHANNEL','PUBLISHED'),('photo','TELEGRAM_CHANNEL','PUBLISHED'),('video','TELEGRAM_CHANNEL','PUBLISHED'),
        ('upload','TELEGRAM_CHANNEL','PUBLISHED'),('draft','TELEGRAM_CHANNEL','PENDING'),('native','GPOINT','PUBLISHED')`);
      await tx.$executeRawUnsafe(`INSERT INTO "MediaAsset" VALUES ('i','IMAGE','READY'),('v','VIDEO','READY'),('u','IMAGE','UPLOADING')`);
      await tx.$executeRawUnsafe(`INSERT INTO "PostMedia" VALUES ('photo','i'),('video','v'),('upload','u')`);
      await tx.$executeRawUnsafe(sql.replace(/^--.*$/gm, '').trim());
      const rows = await tx.$queryRawUnsafe<Array<{ id: string; status: string }>>('SELECT "id","status" FROM "Post" ORDER BY "id"');
      assert.deepEqual(rows.map(r => [r.id, r.status]), [
        ['draft','PENDING'],['native','PUBLISHED'],['photo','PUBLISHED'],['text','HIDDEN'],['upload','HIDDEN'],['video','PUBLISHED'],
      ]);
    });
  } finally { await db.$disconnect(); }
});

test('publication modes control website pages, sitemap, search and media while preserving Mini App access', async () => {
  const { writeFile, mkdir } = await import('node:fs/promises');
  const root = await mkdtemp(join(tmpdir(), 'gpoint-publication-test-'));
  process.env.GPOINT_MEDIA_ROOT = root;
  process.env.API_PORT = '55440';
  process.env.API_HOST = '127.0.0.1';
  process.env.SEARCH_ENABLED = 'false';
  const db = new PrismaClient();
  const stamp = BigInt(Date.now());
  const user = await db.user.create({ data: { telegramUserId: stamp, firstName: 'Publication fixture' } });
  await db.userRole.create({ data: { userId: user.id, role: 'ADMIN' } });
  const creator = await db.creator.create({ data: { slug: 'publication-fixture-' + stamp, displayName: 'Publication fixture',
    profile: { create: { status: 'APPROVED' } }, owners: { create: { userId: user.id } } } });
  const channel = await db.telegramChannel.create({ data: { creatorId: creator.id, telegramChatId: '-' + stamp, status: 'CONNECTED', importPaused: true } });
  const key = 'telegram/smart/fixture/image';
  await mkdir(join(root, 'telegram/smart/fixture'), { recursive: true });
  await writeFile(join(root, key), Buffer.from('fixture'));
  const asset = await db.mediaAsset.create({ data: { creatorId: creator.id, kind: 'VIDEO', storageProvider: 'local', storageKey: key,
    mimeType: 'video/mp4', fileSize: 7, status: 'READY' } });
  const post = await db.post.create({ data: { creatorId: creator.id, type: 'VIDEO', isReel: true, source: 'TELEGRAM_CHANNEL',
    telegramChannelId: channel.id, telegramSourceChatId: channel.telegramChatId, status: 'PUBLISHED',
    caption: 'uniquepublicationfixture' + stamp, publishedAt: new Date(), media: { create: { mediaAssetId: asset.id, sortOrder: 0 } } } });
  const textPost = await db.post.create({ data: { creatorId: creator.id, type: 'TEXT', source: 'TELEGRAM_CHANNEL',
    telegramChannelId: channel.id, telegramSourceChatId: channel.telegramChatId, status: 'PUBLISHED',
    caption: 'legacytextfixture' + stamp, publishedAt: new Date() } });
  const { createSession, createWebSession } = await import('../src/session.js');
  const mini = createSession(user.id);
  const web = createWebSession(user.id);
  const { bootstrap } = await import('../src/main.js');
  const app = await bootstrap();
  const base = 'http://127.0.0.1:55440';
  const request = async (path: string, token?: string, method = 'GET', body?: unknown) => fetch(base + path, {
    method, headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = async (path: string, token?: string) => (await request(path, token)).json() as Promise<any>;
  const patch = async (body: object) => request('/creator/me/telegram-channel', mini, 'PATCH', body);
  try {
    assert.equal((await request('/admin/posts/' + textPost.id + '/APPROVE', mini, 'POST', {})).status, 400);
    // Simulate pre-migration data to verify the query guards independently.
    for (const mode of ['MINI_APP_AND_WEB', 'MINI_APP_ONLY']) {
      await db.post.update({ where: { id: textPost.id }, data: { telegramPublicationMode: mode } });
      for (const path of ['/feed/for-you', '/reels', '/creators/' + creator.slug, '/search?q=legacytextfixture']) {
        const data = await json(path, mini);
        assert.ok(!(data.items ?? data.posts).some((p: any) => p.id === textPost.id), path);
      }
      for (const path of ['/feed/' + textPost.id, '/feed/' + textPost.id + '/comments']) assert.equal((await request(path, mini)).status, 404, path);
      for (const path of ['/showcase/data?kind=post&id=' + textPost.id, '/showcase/page?path=/post/' + textPost.id])
        assert.equal((await request(path)).status, 404, path);
      assert.ok(!(await (await request('/showcase/sitemap.xml')).text()).includes(textPost.id));
      for (const kind of ['feed', 'model']) {
        const data = await json('/showcase/data?kind=' + kind + (kind === 'model' ? '&id=' + creator.slug : ''));
        assert.ok(!data.items.some((p: any) => p.id === textPost.id));
      }
    }
    assert.equal(channel.publicationMode, 'MINI_APP_AND_WEB');
    assert.equal((await request('/showcase/data?kind=reel&id=' + post.id)).status, 200);
    assert.equal((await patch({ publicationMode: 'MINI_APP_ONLY' })).status, 200);
    const saved = await db.telegramChannel.findUniqueOrThrow({ where: { id: channel.id } });
    assert.equal(saved.importPaused, true);
    for (const kind of ['feed', 'reels', 'model']) {
      const data = await json('/showcase/data?kind=' + kind + (kind === 'model' ? '&id=' + creator.slug : ''));
      assert.ok(!data.items.some((p: any) => p.id === post.id), kind);
      if (kind === 'model') assert.equal(data.model.reelsCount, 0);
    }
    for (const path of ['/showcase/data?kind=reel&id=' + post.id, '/showcase/page?path=/reel/' + post.id,
      '/showcase/comments/' + post.id]) assert.equal((await request(path)).status, 404, path);
    assert.ok(!(await (await request('/showcase/sitemap.xml')).text()).includes(post.id));
    assert.ok(!(await json('/search?q=uniquepublicationfixture')).items.some((p: any) => p.id === post.id));
    assert.equal((await request('/search?q=uniquepublicationfixture', web)).status, 403);
    const miniPost = await json('/feed/' + post.id, mini);
    assert.equal(miniPost.id, post.id);
    // Other integration files can publish fixtures concurrently on the shared test DB.
    const appearsInPages = async (path: string) => {
      const seen = new Set<string>(); let cursor: string | null = null;
      do {
        const page = await json(path + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''), mini);
        if (page.items.some((p: any) => p.id === post.id)) return true;
        cursor = page.nextCursor ?? null;
        if (cursor && seen.has(cursor)) throw new Error('Repeated feed cursor');
        if (cursor) seen.add(cursor);
      } while (cursor && seen.size < 100);
      return false;
    };
    assert.ok(await appearsInPages('/feed/for-you'));
    assert.ok(await appearsInPages('/reels'));
    assert.ok((await json('/creators/' + creator.slug, mini)).posts.some((p: any) => p.id === post.id));
    assert.equal((await request('/media/assets/' + asset.id)).status, 404);
    assert.equal((await request(miniPost.media[0].readUrl)).status, 200);
    assert.equal((await patch({ importPaused: false })).status, 200);
    assert.equal((await db.telegramChannel.findUniqueOrThrow({ where: { id: channel.id } })).publicationMode, 'MINI_APP_ONLY');
    assert.equal((await patch({ publicationMode: 'MINI_APP_AND_WEB' })).status, 200);
    assert.equal((await request('/showcase/data?kind=reel&id=' + post.id)).status, 200);
    assert.ok((await (await request('/showcase/sitemap.xml')).text()).includes(post.id));
    assert.equal((await request('/media/assets/' + asset.id)).status, 200);
    assert.equal((await patch({ publicationMode: 'HASHTAG' })).status, 400);
    assert.equal((await patch({ importMode: 'AUTO' })).status, 400);
    // Reconnecting another channel must not change the destination of older posts.
    assert.equal((await patch({ publicationMode: 'MINI_APP_ONLY' })).status, 200);
    await db.telegramChannel.update({ where: { id: channel.id }, data: { telegramChatId: '-new-' + stamp } });
    assert.equal((await patch({ publicationMode: 'MINI_APP_AND_WEB' })).status, 200);
    assert.equal((await request('/showcase/data?kind=reel&id=' + post.id)).status, 404);
  } finally {
    await app.close();
    await db.postMedia.deleteMany({ where: { postId: post.id } });
    await db.post.delete({ where: { id: post.id } });
    await db.post.delete({ where: { id: textPost.id } });
    await db.mediaAsset.delete({ where: { id: asset.id } });
    await db.telegramChannel.delete({ where: { id: channel.id } });
    await db.creatorOwner.deleteMany({ where: { creatorId: creator.id } });
    await db.creatorProfile.deleteMany({ where: { creatorId: creator.id } });
    await db.creator.delete({ where: { id: creator.id } });
    await db.userRole.deleteMany({ where: { userId: user.id } });
    await db.user.delete({ where: { id: user.id } });
    await db.$disconnect();
    await rm(root, { recursive: true, force: true });
  }
});
