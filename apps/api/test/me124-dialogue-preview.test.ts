import test from 'node:test';
import assert from 'node:assert/strict';
import { sendMe124ContentAwarenessPreview } from '../src/codex-test-subscriber.js';
import { awarenessSourceVersion } from '../src/content-awareness.js';

const requestId = '00000000-0000-4000-8000-000000000001';
function fixture(used = 0, owned = true) {
  const updates: any[] = [], sends: any[] = [];
  const media = { status: 'READY', creatorId: 'creator', storageKey: 'key' };
  const tx = { $executeRaw: async () => 1, productEvent: {
    count: async () => used, findFirst: async () => null, create: async () => ({ id: 'event' }),
  } };
  const db = {
    creator: { findFirst: async () => owned ? { profile: { erosGenomeId: 'genome' } } : null },
    $transaction: async (fn: any) => fn(tx),
    codexTestSubscriber: { upsert: async () => ({ id: 'synthetic', instanceId: null }), updateMany: async () => ({ count: 1 }) },
    contentAwareness: { findMany: async () => [{ postId: 'post', mediaAssetId: 'asset', sourceVersion: awarenessSourceVersion('asset', 'key'),
      description: 'white dress', keywords: ['white', 'dress'], postMedia: { media, post: { publishedAt: new Date('2026-12-01T00:00:00Z') } } }] },
    contentAwarenessConversation: { upsert: async () => ({}) },
    productEvent: { update: async (args: unknown) => { updates.push(args); } },
  };
  const eros = { startSession: async () => ({ sessionId: 'session', instanceId: 'instance' }),
    sendMessage: async (...args: unknown[]) => { sends.push(args); return { id: 'reply', text: 'A white dress.', contentTraitInjected: true }; } };
  return { db, eros, updates, sends };
}

test('ME-124 preview is owner-scoped, uses synthetic identity and records native trait evidence', async () => {
  const previous = process.env.GPOINT_CODEX_OWNER_USER_IDS;
  process.env.GPOINT_CODEX_OWNER_USER_IDS = 'owner';
  try {
    const f = fixture();
    const result = await sendMe124ContentAwarenessPreview(f.db as any, f.eros as any, 'owner', 'creator', requestId, 'white dress');
    assert.deepEqual(result.searchPostIds, ['post']);
    assert.equal(result.contentTraitInjected, true);
    assert.match(f.sends[0][0], /^[0-9a-f-]{36}$/);
    assert.equal(f.sends[0][5].contentTrait.tag, 'gpoint_content_context');
    assert.equal(f.sends[0][5].worldEnrollment, false);
    assert.equal(f.updates[0].data.metadataJson.state, 'COMPLETED');
    for (const [owner, owned, used] of [['other', true, 0], ['owner', false, 0], ['owner', true, 20]] as const) {
      const bad = fixture(used, owned);
      await assert.rejects(sendMe124ContentAwarenessPreview(bad.db as any, bad.eros as any, owner, 'creator', requestId, 'white dress'));
      assert.equal(bad.sends.length, 0);
    }
  } finally {
    if (previous === undefined) delete process.env.GPOINT_CODEX_OWNER_USER_IDS; else process.env.GPOINT_CODEX_OWNER_USER_IDS = previous;
  }
});
