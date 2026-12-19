import test from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { localizedPostCaption } from '../src/post-localization.js';
import { createSession } from '../src/session.js';
import { creatorImportedContentForSession, hideImportedContentForSession, IMPORTED_CONTENT_PAGE_SIZE } from '../src/creator-imported-content.js';

function makeDb({ owner = { creatorId: 'creator-a' }, rows = [], records = [], updateCount = 1 }: { owner?: { creatorId: string } | null; rows?: any[]; records?: any[]; updateCount?: number } = {}) {
  const calls: any[] = [];
  return {
    calls,
    creatorOwner: { findFirst: async (args: unknown) => { calls.push(['owner', args]); return owner; } },
    post: {
      count: async (args: unknown) => { calls.push(['count', args]); return (args as any).where.isReel ? 2 : 3; },
      findMany: async (args: unknown) => { calls.push(['findMany', args]); return records; },
      updateMany: async (args: unknown) => { calls.push(['updateMany', args]); return { count: updateCount }; },
    },
    $queryRaw: async (query: any) => { calls.push(['query', query]); return rows; },
  };
}

test('imported content requires a session and an owned non-test creator', async () => {
  const db = makeDb({ owner: null });
  await assert.rejects(creatorImportedContentForSession(undefined, {}, db as any), UnauthorizedException);
  await assert.rejects(creatorImportedContentForSession(createSession('other-user'), {}, db as any), NotFoundException);
  const ownerCall = db.calls.find(([name]) => name === 'owner')?.[1];
  assert.deepEqual(ownerCall, {
    where: { userId: 'other-user', role: 'OWNER', creator: { profile: { isTestPersona: false } } },
    select: { creatorId: true },
  });
});

test('imported content reports whole-library totals and only returns Telegram-sourced posts', async () => {
  const db = makeDb({
    rows: [{ id: 'post-a', sortAt: new Date('2026-12-10T12:00:00.000Z') }],
    records: [{ id: 'post-a', isReel: false, caption: 'Imported caption', status: 'PUBLISHED', telegramMessageId: 52, telegramChannel: { username: 'models_hub' }, media: [{ media: { id: 'asset-a', kind: 'IMAGE' } }] }],
  });
  const result = await creatorImportedContentForSession(createSession('owner'), { filter: 'POSTS' }, db as any);
  assert.deepEqual(result.stats, { totalImported: 5, posts: 3, reels: 2 });
  assert.deepEqual(result.items, [{
    id: 'post-a', type: 'POST', caption: 'Imported caption', status: 'PUBLISHED',
    publishedAt: '2026-12-10T12:00:00.000Z', telegramUrl: 'https://t.me/models_hub/52',
    media: [{ id: 'asset-a', kind: 'IMAGE', readUrl: '/media/assets/asset-a' }],
  }]);
  const sql = db.calls.find(([name]) => name === 'query')?.[1];
  assert.match(sql.sql, /p\."source" = 'TELEGRAM_CHANNEL'/);
  assert.match(sql.sql, /p\."isReel" = false/);
  assert.match(sql.sql, /p\."status" = 'PUBLISHED'/);
  assert.match(sql.sql, /COALESCE\(p\."telegramPublishedAt", p\."publishedAt", p\."createdAt"\) DESC, p\."id" DESC/);
  assert.deepEqual(db.calls.filter(([name]) => name === 'count').map(([, args]) => args.where), [
    { creatorId: 'creator-a', source: 'TELEGRAM_CHANNEL', status: 'PUBLISHED', isReel: false },
    { creatorId: 'creator-a', source: 'TELEGRAM_CHANNEL', status: 'PUBLISHED', isReel: true },
  ]);
  assert.deepEqual(db.calls.find(([name]) => name === 'findMany')?.[1].where, {
    id: { in: ['post-a'] }, creatorId: 'creator-a', source: 'TELEGRAM_CHANNEL', status: 'PUBLISHED',
  });
});

test('pagination uses stable date and id cursor and returns the last visible row cursor', async () => {
  const at = new Date('2026-12-09T15:00:00.000Z');
  const rows = Array.from({ length: IMPORTED_CONTENT_PAGE_SIZE + 1 }, (_, index) => ({ id: `post-${index}`, sortAt: new Date(at.getTime() - index) }));
  const db = makeDb({ rows, records: rows.slice(0, IMPORTED_CONTENT_PAGE_SIZE).map((row) => ({ ...row, isReel: true, caption: null, status: 'PUBLISHED', media: [] })) });
  const result = await creatorImportedContentForSession(createSession('owner'), { filter: 'REELS' }, db as any);
  assert.equal(result.items.length, IMPORTED_CONTENT_PAGE_SIZE);
  assert.equal(result.items[0].type, 'REEL');
  assert.equal(result.items[0].caption, null);
  assert.ok(result.nextCursor);
  const parsed = JSON.parse(Buffer.from(result.nextCursor!, 'base64url').toString('utf8'));
  assert.deepEqual(parsed, { at: rows[IMPORTED_CONTENT_PAGE_SIZE - 1].sortAt.toISOString(), id: `post-${IMPORTED_CONTENT_PAGE_SIZE - 1}` });
  const nextDb = makeDb({ rows: [], records: [] });
  await creatorImportedContentForSession(createSession('owner'), { cursor: result.nextCursor! }, nextDb as any);
  const sql = nextDb.calls.find(([name]) => name === 'query')?.[1];
  assert.match(sql.sql, /COALESCE\(p\."telegramPublishedAt", p\."publishedAt", p\."createdAt"\) = \?/);
  assert.match(sql.sql, /p\."id" < \?/);
});

test('invalid filters and malformed cursors fail closed', async () => {
  const db = makeDb();
  const token = createSession('owner');
  await assert.rejects(creatorImportedContentForSession(token, { filter: 'HIDDEN' }, db as any), BadRequestException);
  await assert.rejects(creatorImportedContentForSession(token, { cursor: 'not-a-cursor' }, db as any), BadRequestException);
});

test('hiding affects only an imported post owned by the authenticated creator', async () => {
  const db = makeDb();
  assert.deepEqual(await hideImportedContentForSession(createSession('owner'), 'telegram-post', db as any), { status: 'HIDDEN' });
  assert.deepEqual(db.calls.find(([name]) => name === 'updateMany')?.[1], {
    where: { id: 'telegram-post', creatorId: 'creator-a', source: 'TELEGRAM_CHANNEL' },
    data: { status: 'HIDDEN' },
  });
  await assert.rejects(hideImportedContentForSession(undefined, 'telegram-post', db as any), UnauthorizedException);
  await assert.rejects(hideImportedContentForSession(createSession('other-user'), 'foreign-post', makeDb({ updateCount: 0 }) as any), NotFoundException);
  await assert.rejects(hideImportedContentForSession(createSession('owner'), 'manual-post', makeDb({ updateCount: 0 }) as any), NotFoundException);
});

test('saved English translation is selected only for the current source revision', async () => {
  const sourceText = 'Привет';
  const post = { sourceText, sanitizedText: sourceText, caption: 'old', translations: [
    { language: 'en', text: 'Hello', sourceHash: createHash('sha256').update(sourceText).digest('hex') },
  ] };
  assert.equal(localizedPostCaption(post, 'en-US,en;q=0.9'), 'Hello');
  assert.equal(localizedPostCaption(post, 'ru'), sourceText);
  assert.equal(localizedPostCaption({ ...post, sourceText: 'Изменено' }, 'en'), sourceText);
  assert.equal(localizedPostCaption({ ...post, translations: [] }, 'en'), sourceText);
  const db = makeDb({ rows: [{ id: 'a', sortAt: new Date() }], records: [{ id: 'a', ...post, media: [] }] });
  const result = await creatorImportedContentForSession(createSession('owner'), {}, db as any, 'en');
  assert.equal(result.items[0].caption, 'Hello');
});
