import test from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { createSession } from '../src/session.js';
import { creatorImportedContentForSession, hideImportedContentForSession, importedReason, IMPORTED_CONTENT_PAGE_SIZE } from '../src/creator-imported-content.js';

test('import diagnostics expose safe, specific reasons and hide unknown values', () => {
  assert.equal(importedReason('analysis-invalid-json'), 'The content check returned invalid JSON.');
  assert.equal(importedReason('analysis-provider-http-503'), 'The content check provider returned HTTP 503.');
  assert.equal(importedReason('analysis-invalid-media'), 'The content check returned inconsistent media identifiers.');
  assert.equal(importedReason('analysis-cost-unknown'), 'The content check cost could not be confirmed.');
  assert.equal(importedReason('analysis-provider-http-secret'), 'Unable to determine the reason.');
});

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

test('unified results use actual post state, safe reasons and complete totals', async () => {
  const at = new Date('2026-12-10T12:00:00Z');
  const db = makeDb({ rows: [{ totals: { posts: 3, reels: 2, attention: 1, processing: 2 }, page: [
    { key: 'j:1', postId: 'post-a', sortAt: at, displayStatus: 'PUBLISHED', reason: 'published', reel: false, messageId: 52, username: 'models_hub' },
    { key: 'j:2', postId: null, sortAt: at, displayStatus: 'RETRY', reason: 'budget-paused', nextAttemptAt: at, reel: true },
    { key: 'j:3', postId: null, sortAt: at, displayStatus: 'REVIEW', reason: 'secret-provider-error', reel: false },
  ] }], records: [{ id: 'post-a', status: 'PUBLISHED', caption: 'Original', sourceLanguage: 'ru',
    translations: [{ language: 'en', text: 'English', provider: 'openrouter' }], media: [{ media: { id: 'asset-a', kind: 'IMAGE' } }] }] });
  const result = await creatorImportedContentForSession(createSession('owner'), { filter: 'ALL', language: 'en' }, db as any);
  assert.deepEqual(result.stats, { totalImported: 5, posts: 3, reels: 2, attention: 1, processing: 2 });
  assert.equal(result.items[0].caption, 'English');
  assert.equal(result.items[0].telegramUrl, 'https://t.me/models_hub/52');
  assert.equal(result.items[1].reason, 'Daily import budget reached.');
  assert.equal(result.items[1].nextAttemptAt, at.toISOString());
  assert.equal(result.items[2].reason, 'Unable to determine the reason.');
  assert.equal(result.items[2].media.length, 0);
  assert.match(db.calls.find(([n]) => n === 'query')[1].sql, /DISTINCT ON/);
});
test('keyset pagination uses a stable source key and date', async () => {
  const at = new Date('2026-12-09T15:00:00Z');
  const page = Array.from({ length: IMPORTED_CONTENT_PAGE_SIZE+1 }, (_, i) => ({ key: 'j:'+i, sortAt: at, displayStatus: 'QUEUED', reel: false }));
  const db = makeDb({ rows: [{ totals: { posts: 0, reels: 0, attention: 0, processing: 25 }, page }] });
  const result = await creatorImportedContentForSession(createSession('owner'), { filter: 'PROCESSING' }, db as any);
  assert.equal(result.items.length, IMPORTED_CONTENT_PAGE_SIZE);
  assert.deepEqual(JSON.parse(Buffer.from(result.nextCursor!, 'base64url').toString()), { at: at.toISOString(), id: 'j:23' });
  await creatorImportedContentForSession(createSession('owner'), { cursor: result.nextCursor! }, db as any);
  assert.match(db.calls.filter(([n]) => n === 'query').at(-1)[1].sql, /"sortAt", "key"/);
});

test('invalid filters and malformed cursors fail closed', async () => {
  const db = makeDb();
  const token = createSession('owner');
  await assert.rejects(creatorImportedContentForSession(token, { filter: 'INVALID' }, db as any), BadRequestException);
  await assert.rejects(creatorImportedContentForSession(token, { cursor: 'not-a-cursor' }, db as any), BadRequestException);
});

test('hiding affects only an imported post owned by the authenticated creator', async () => {
  const db = makeDb();
  assert.deepEqual(await hideImportedContentForSession(createSession('owner'), 'telegram-post', db as any), { status: 'HIDDEN' });
  assert.deepEqual(db.calls.find(([name]) => name === 'updateMany')?.[1], {
    where: { id: 'telegram-post', creatorId: 'creator-a', source: 'TELEGRAM_CHANNEL', status: 'PUBLISHED' },
    data: { status: 'HIDDEN' },
  });
  await assert.rejects(hideImportedContentForSession(undefined, 'telegram-post', db as any), UnauthorizedException);
  await assert.rejects(hideImportedContentForSession(createSession('other-user'), 'foreign-post', makeDb({ updateCount: 0 }) as any), NotFoundException);
  await assert.rejects(hideImportedContentForSession(createSession('owner'), 'manual-post', makeDb({ updateCount: 0 }) as any), NotFoundException);
});
