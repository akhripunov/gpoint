import test from 'node:test';
import assert from 'node:assert/strict';
import { sendMe124ContentAwarenessPreview } from '../src/codex-test-subscriber.js';
import { ErosGhostedError } from '../src/eros-adapter.js';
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
    codexTestSubscriber: { upsert: async () => ({ id: 'synthetic', instanceId: null }), findUnique: async () => null as { id: string; instanceId: string } | null, updateMany: async () => ({ count: 1 }) },
    contentAwareness: { findMany: async () => [{ postId: 'post', mediaAssetId: 'asset', sourceVersion: awarenessSourceVersion('asset', 'key'),
      description: 'white dress', keywords: ['white', 'dress'], postMedia: { media, post: { publishedAt: new Date('2026-12-01T00:00:00Z') } } }] },
    contentAwarenessConversation: { upsert: async () => ({}), findUnique: async () => null, deleteMany: async () => ({count:0}) },
    productEvent: { update: async (args: unknown) => { updates.push(args); } },
  };
  const eros = { sessions: async (_user: string) => [{ sessionId: 'session', instanceId: 'instance', channel: 'text' }],
    history: async (_user: string, _session: string) => ({ messages: [{ id: 'user-message', role: 'user', client_msg_id: requestId, turn: { status: 'ghosted' } }] }),
    startSession: async () => ({ sessionId: 'session', instanceId: 'instance' }),
    sendMessage: async (...args: unknown[]) => { sends.push(args); return { id: 'reply', text: 'A white dress.', contentTraitInjected: true }; } };
  return { db, eros, updates, sends, tx };
}

test('ME-124 preview is owner-scoped, uses synthetic identity and records native trait evidence', async () => {
  const previous = process.env.GPOINT_CODEX_OWNER_USER_IDS;
  process.env.GPOINT_CODEX_OWNER_USER_IDS = 'owner';
  try {
    const f = fixture();
    const result = await sendMe124ContentAwarenessPreview(f.db as any, f.eros as any, 'owner', 'creator', requestId, 'white dress');
    assert.ok('searchPostIds' in result);
    assert.deepEqual(result.searchPostIds, ['post']);
    assert.equal(result.contentTraitInjected, true);
    assert.match(f.sends[0][0], /^[0-9a-f-]{36}$/);
    assert.equal(f.sends[0][5].contentTrait.tag, 'gpoint_content_context');
    assert.equal(f.sends[0][5].worldEnrollment, false);
    assert.equal(f.updates.at(-1).data.metadataJson.state, 'COMPLETED');
    for (const [owner, owned, used] of [['other', true, 0], ['owner', false, 0], ['owner', true, 20]] as const) {
      const bad = fixture(used, owned);
      await assert.rejects(sendMe124ContentAwarenessPreview(bad.db as any, bad.eros as any, owner, 'creator', requestId, 'white dress'));
      assert.equal(bad.sends.length, 0);
    }
  } finally {
    if (previous === undefined) delete process.env.GPOINT_CODEX_OWNER_USER_IDS; else process.env.GPOINT_CODEX_OWNER_USER_IDS = previous;
  }
});


test('preview records pre-dispatch failure and only permits an explicitly safe same-ID retry', async () => {
  const previous = process.env.GPOINT_CODEX_OWNER_USER_IDS;
  process.env.GPOINT_CODEX_OWNER_USER_IDS = 'owner';
  try {
    const f = fixture();
    f.db.codexTestSubscriber.upsert = async () => { throw Error('slot constraint'); };
    await assert.rejects(sendMe124ContentAwarenessPreview(f.db as any, f.eros as any, 'owner', 'creator', requestId, 'white dress'));
    assert.equal(f.updates.at(-1).data.metadataJson.state, 'FAILED_BEFORE_DISPATCH');
    assert.equal(f.sends.length, 0);
    const g = fixture();
    g.eros.startSession = async () => { throw Error('external uncertainty'); };
    await assert.rejects(sendMe124ContentAwarenessPreview(g.db as any, g.eros as any, 'owner', 'creator', requestId, 'white dress'));
    assert.equal(g.updates.at(-1).data.metadataJson.state, 'FAILED_OR_UNKNOWN');
  } finally {
    if (previous === undefined) delete process.env.GPOINT_CODEX_OWNER_USER_IDS; else process.env.GPOINT_CODEX_OWNER_USER_IDS = previous;
  }
});


test('same-ID preview retries require a matching explicitly pre-dispatch failure', async () => {
  const previous = process.env.GPOINT_CODEX_OWNER_USER_IDS;
  process.env.GPOINT_CODEX_OWNER_USER_IDS = 'owner';
  try {
    for (const [state, owner, accepted] of [
      ['FAILED_BEFORE_DISPATCH', 'owner', true], ['FAILED_OR_UNKNOWN', 'owner', false],
      ['FAILED_BEFORE_DISPATCH', 'other', false], ['COMPLETED', 'owner', false],
    ] as const) {
      const f = fixture(20);
      let claimed = false;
      const events: any = f.tx.productEvent;
      f.db.codexTestSubscriber.findUnique = async () => null;
      events.findFirst = async ({ where }: any) => where.eventType === 'OWNER_TEST_RELATIONSHIP_RESET_DONE' ? null : ({ id: 'existing', userId: owner, creatorId: 'creator', metadataJson: { state } });
      events.update = async () => { claimed = true; return { id: 'existing' }; };
      const operation = sendMe124ContentAwarenessPreview(f.db as any, f.eros as any, 'owner', 'creator', requestId, 'white dress');
      if (accepted) await operation; else await assert.rejects(operation);
      assert.equal(claimed, accepted);
      assert.equal(f.sends.length, accepted ? 1 : 0);
    }
  } finally {
    if (previous === undefined) delete process.env.GPOINT_CODEX_OWNER_USER_IDS; else process.env.GPOINT_CODEX_OWNER_USER_IDS = previous;
  }
});


test('a completed owner reset scopes the twenty-attempt budget to its acceptance run', async () => {
  const previous = process.env.GPOINT_CODEX_OWNER_USER_IDS;
  process.env.GPOINT_CODEX_OWNER_USER_IDS = 'owner';
  try {
    const f = fixture();
    const resetAt = new Date('2026-12-30T17:00:00Z');
    let counted: any;
    const events: any = f.tx.productEvent;
    events.findFirst = async ({ where }: any) => where.eventType === 'OWNER_TEST_RELATIONSHIP_RESET_DONE' ? { createdAt: resetAt } : null;
    events.count = async ({ where }: any) => { counted = where; return 19; };
    await sendMe124ContentAwarenessPreview(f.db as any, f.eros as any, 'owner', 'creator', requestId, 'white dress');
    assert.deepEqual(counted, { eventType: 'ME124_CONTENT_AWARENESS_DIALOGUE', userId: 'owner', creatorId: 'creator', createdAt: { gte: resetAt } });
    events.count = async () => 20;
    await assert.rejects(sendMe124ContentAwarenessPreview(f.db as any, f.eros as any, 'owner', 'creator', requestId, 'white dress'));
    assert.equal(f.sends.length, 1);
  } finally {
    if (previous === undefined) delete process.env.GPOINT_CODEX_OWNER_USER_IDS; else process.env.GPOINT_CODEX_OWNER_USER_IDS = previous;
  }
});


test('terminal preview ghosts reconcile the exact original ID without sending again', async () => {
  const previous = process.env.GPOINT_CODEX_OWNER_USER_IDS;
  process.env.GPOINT_CODEX_OWNER_USER_IDS = 'owner';
  try {
    for (const status of ['ghosted', 'pending', 'answered'] as const) {
      const f = fixture();
      const events: any = f.tx.productEvent;
      events.findFirst = async ({ where }: any) => where.eventType === 'OWNER_TEST_RELATIONSHIP_RESET_DONE'
        ? null : ({ id: 'event', userId: 'owner', creatorId: 'creator', metadataJson: { state: 'FAILED_OR_UNKNOWN' } });
      events.update = async (args: unknown) => { f.updates.push(args); return { id: 'event' }; };
      f.db.codexTestSubscriber.findUnique = async () => ({ id: 'synthetic', instanceId: 'instance' });
      f.eros.history = async () => ({ messages: [{ id: 'user-message', role: 'user', client_msg_id: requestId, turn: { status } }] });
      const op = sendMe124ContentAwarenessPreview(f.db as any, f.eros as any, 'owner', 'creator', requestId, 'white dress');
      if (status === 'ghosted') {
        assert.deepEqual(await op, { status: 'ghosted', clientMessageId: requestId });
        assert.equal(f.updates.at(-1).data.metadataJson.state, 'GHOSTED');
      } else {
        await assert.rejects(op);
        assert.equal(f.updates.length, 0);
      }
      assert.equal(f.sends.length, 0);
    }
    const f = fixture();
    f.eros.sendMessage = async () => { throw new ErosGhostedError(); };
    assert.deepEqual(await sendMe124ContentAwarenessPreview(f.db as any, f.eros as any, 'owner', 'creator', requestId, 'white dress'),
      { status: 'ghosted', clientMessageId: requestId });
    assert.equal(f.updates.at(-1).data.metadataJson.state, 'GHOSTED');
  } finally {
    if (previous === undefined) delete process.env.GPOINT_CODEX_OWNER_USER_IDS; else process.env.GPOINT_CODEX_OWNER_USER_IDS = previous;
  }
});

test('preview clears a stale publication reference even when Eros ghosts', async () => {
  const prior = process.env.GPOINT_CODEX_OWNER_USER_IDS;
  process.env.GPOINT_CODEX_OWNER_USER_IDS = 'owner';
  try {
    const f = fixture();
    let cleared = false;
    (f.db.contentAwarenessConversation as any).findUnique = async () => ({postId:'old-post'});
    (f.db.contentAwarenessConversation as any).deleteMany = async ({where}:any) => {
      assert.equal(where.postId,'old-post'); cleared = true; return {count:1};
    };
    f.eros.sendMessage = async () => { throw new ErosGhostedError(); };
    const result = await sendMe124ContentAwarenessPreview(f.db as any,f.eros as any,'owner','creator',requestId,'Hello there');
    assert.ok('status' in result && result.status === 'ghosted');
    assert.equal(cleared,true);
  } finally {
    if (prior === undefined) delete process.env.GPOINT_CODEX_OWNER_USER_IDS; else process.env.GPOINT_CODEX_OWNER_USER_IDS = prior;
  }
});
