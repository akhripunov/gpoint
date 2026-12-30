import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ErosEngineClient } from '../src/eros-adapter.js';
import * as reset from '../src/owner-test-relationship-reset.js';
const pair = { ownerUserId: 'owner_a', creatorId: 'creator_a' };
const secret = 'a'.repeat(48);
const scope = { ...pair, erosUserId: '11111111-1111-4111-8111-111111111111', instanceId: '22222222-2222-4222-8222-222222222222' };

test('reset is disabled unless the exact owner and creator are explicitly allowed', () => {
  assert.ok(reset);
  assert.equal(reset.isOwnerTestResetPair(pair, undefined), false);
  assert.equal(reset.isOwnerTestResetPair(pair, '*'), false);
  const allow = JSON.stringify([pair]);
  assert.equal(reset.isOwnerTestResetPair(pair, allow), true);
  assert.equal(reset.isOwnerTestResetPair({ ...pair, creatorId: 'creator_b' }, allow), false);
  assert.equal(reset.isOwnerTestResetPair({ ...pair, ownerUserId: 'owner_b' }, allow), false);
  assert.equal(reset.isOwnerTestResetPair(pair, JSON.stringify([{ ownerUserId: '*', creatorId: 'creator_a' }])), false);
});

test('backup proof is bound to the exact relationship, fresh and tamper evident', () => {
  assert.ok(reset);
  const now = 1_800_000_000_000;
  const proof = reset.signOwnerTestBackupProof(scope, 'a'.repeat(64), 'b'.repeat(64), now, secret);
  assert.equal(reset.verifyOwnerTestBackupProof(proof, scope, now, secret).backupSha256, 'a'.repeat(64));
  assert.throws(() => reset.verifyOwnerTestBackupProof(proof, { ...scope, creatorId: 'creator_b' }, now, secret));
  assert.throws(() => reset.verifyOwnerTestBackupProof(proof, scope, now + 600_001, secret));
  assert.throws(() => reset.verifyOwnerTestBackupProof(proof + 'x', scope, now, secret));
  assert.throws(() => reset.verifyOwnerTestBackupProof(proof, scope, now, 'wrong'));
});

test('session fingerprint is order independent and changes when activity changes', () => {
  assert.ok(reset);
  const a = { sessionId: '11111111-1111-4111-8111-111111111111', channel: 'text' as const, lastActiveAt: '2026-01-01T00:00:00.000Z' };
  const b = { sessionId: '22222222-2222-4222-8222-222222222222', channel: 'voice' as const, lastActiveAt: '2026-01-02T00:00:00.000Z' };
  assert.equal(reset.ownerTestSessionFingerprint([a,b]), reset.ownerTestSessionFingerprint([b,a]));
  assert.notEqual(reset.ownerTestSessionFingerprint([a]), reset.ownerTestSessionFingerprint([{ ...a, lastActiveAt: b.lastActiveAt }]));
});

type Row = { id: string; userId: string; creatorId: string; eventType: string; entityId?: string; metadataJson?: any };
function fixture() {
  const events: Row[] = [];
  const context = new Map<string, { postId: string; updatedAt: Date }>([
    ['owner_a:creator_a', { postId: 'post_a', updatedAt: new Date('2026-01-01T00:00:00Z') }],
    ['owner_b:creator_b', { postId: 'post_b', updatedAt: new Date('2026-01-01T00:00:00Z') }],
  ]);
  let reserved = false;
  let queue = Promise.resolve();
  function matches(row: Row, where: any) {
    return Object.entries(where).every(([key, value]) => value && typeof value === 'object' && 'in' in value
      ? (value as any).in.includes((row as any)[key]) : (row as any)[key] === value);
  }
  const key = (where: any) => where.userId_creatorId.userId + ':' + where.userId_creatorId.creatorId;
  const db: any = {
    $queryRaw: async () => [],
    productEvent: {
      findFirst: async ({ where }: any) => events.find(e => matches(e, where)) ?? null,
      create: async ({ data }: any) => { const row = { id: String(events.length + 1), ...data }; events.push(row); return row; },
      update: async ({ where, data }: any) => { const row = events.find(e => e.id === where.id)!; Object.assign(row, data); return row; },
      updateMany: async ({ where, data }: any) => { let count = 0; for (const row of events) if (matches(row, where)) { Object.assign(row, data); count++; } return { count }; },
    },
    pointsReservation: { findFirst: async () => reserved ? { clientMessageId: 'pending' } : null },
    erosRelationshipMapping: { findUnique: async () => ({ instanceId: scope.instanceId }) },
    contentAwarenessConversation: {
      findUnique: async ({ where }: any) => context.get(key(where)) ?? null,
      deleteMany: async ({ where }: any) => {
        const k = where.userId + ':' + where.creatorId;
        if (context.get(k)?.postId !== where.postId) return { count: 0 };
        context.delete(k); return { count: 1 };
      },
    },
    $transaction: async (fn: (tx: any) => Promise<any>) => {
      const prior = queue;
      let release!: () => void;
      queue = new Promise<void>(resolve => { release = resolve; });
      await prior;
      const snapshot = structuredClone(events);
      const contexts = structuredClone(context);
      try { return await fn(db); } catch (error) {
        events.splice(0, events.length, ...snapshot);
        context.clear(); for (const [k,v] of contexts) context.set(k,v);
        throw error;
      } finally { release(); }
    },
  };
  const initial = { sessionId: '33333333-3333-4333-8333-333333333333', instanceId: scope.instanceId,
    channel: 'text' as const, lastActiveAt: '2026-01-01T00:00:00.000Z' };
  let sessions = [initial];
  let calls = 0;
  let interrupt = false;
  let failBeforeArchive = false;
  const eros: any = {
    sessions: async () => structuredClone(sessions),
    hasInstanceGroupMembership: async () => false,
    archiveSessions: async () => { calls++; if (failBeforeArchive) throw Error('network'); sessions = []; if (interrupt) throw Error('network'); },
  };
  const now = 1_800_000_000_000;
  const proof = reset.signOwnerTestBackupProof(scope, 'a'.repeat(64), reset.ownerTestSessionFingerprint([initial]), now, secret);
  const requestId = '44444444-4444-4444-8444-444444444444';
  return { db, eros, events, context, initial, now, proof, requestId, get calls() { return calls; },
    setReserved: (v: boolean) => { reserved = v; }, setInterrupt: (v: boolean) => { interrupt = v; },
    setFailBeforeArchive: () => { failBeforeArchive = true; },
    setSessions: (v: typeof sessions) => { sessions = v; } };
}

test('reset refuses outstanding Points and active sends without archiving', async () => {
  const f = fixture();
  f.setReserved(true);
  await assert.rejects(reset.archiveOwnerTestRelationship(f.db, f.eros, scope, f.requestId, f.proof, secret, f.now), /PENDING/);
  f.setReserved(false);
  const marker = await reset.beginOwnerTestSend(f.db, pair, JSON.stringify([pair]));
  await assert.rejects(reset.archiveOwnerTestRelationship(f.db, f.eros, scope, f.requestId, f.proof, secret, f.now), /PENDING/);
  await reset.finishOwnerTestSend(f.db, marker);
  assert.equal(f.calls, 0);
});

test('reset is scoped, idempotent and preserves unrelated context', async () => {
  const f = fixture();
  const result = await reset.archiveOwnerTestRelationship(f.db, f.eros, scope, f.requestId, f.proof, secret, f.now);
  assert.equal(result.status, 'completed');
  assert.equal(f.calls, 1);
  assert.equal(f.context.has('owner_a:creator_a'), false);
  assert.equal(f.context.get('owner_b:creator_b')?.postId, 'post_b');
  f.setSessions([f.initial]);
  await reset.archiveOwnerTestRelationship(f.db, f.eros, scope, f.requestId, f.proof, secret, f.now + 900_000);
  assert.equal(f.calls, 1, 'a completed retry must not archive a new session');
});

test('changed sessions fail before creating a reset fence', async () => {
  const f = fixture();
  f.setSessions([{ ...f.initial, lastActiveAt: '2026-01-02T00:00:00.000Z' }]);
  await assert.rejects(reset.archiveOwnerTestRelationship(f.db, f.eros, scope, f.requestId, f.proof, secret, f.now), /SESSION_CHANGED/);
  assert.equal(f.events.length, 0);
  assert.equal(f.calls, 0);
});

test('uncertain archive remains fenced and an exact retry reconciles without another archive', async () => {
  const f = fixture();
  f.setInterrupt(true);
  await assert.rejects(reset.archiveOwnerTestRelationship(f.db, f.eros, scope, f.requestId, f.proof, secret, f.now), /network/);
  await assert.rejects(reset.beginOwnerTestSend(f.db, pair, JSON.stringify([pair])), /RESET_PENDING/);
  await reset.archiveOwnerTestRelationship(f.db, f.eros, scope, f.requestId, f.proof, secret, f.now + 900_000);
  assert.equal(f.calls, 1);
  assert.equal(f.context.has('owner_a:creator_a'), false);
});

test('local send errors release the fence while uncertain sends stay fenced', async () => {
  const f = fixture();
  const previous = process.env.GPOINT_OWNER_TEST_RESET_PAIRS;
  process.env.GPOINT_OWNER_TEST_RESET_PAIRS = JSON.stringify([pair]);
  try {
    await assert.rejects(reset.withOwnerTestSend(f.db, pair, async () => { throw Error('local'); }), /local/);
    await assert.rejects(reset.withOwnerTestSend(f.db, pair, async dispatch => { await dispatch({ erosUserId: scope.erosUserId, sessionId: scope.instanceId }); throw Error('unknown'); }, scope.erosUserId), /unknown/);
    await assert.rejects(reset.archiveOwnerTestRelationship(f.db, f.eros, scope, f.requestId, f.proof, secret, f.now), /PENDING/);
  } finally {
    if (previous === undefined) delete process.env.GPOINT_OWNER_TEST_RESET_PAIRS;
    else process.env.GPOINT_OWNER_TEST_RESET_PAIRS = previous;
  }
});

test('operator backup proof and fingerprint agree with the API', () => {
  const script = fileURLToPath(new URL('../../../scripts/prepare-owner-test-reset-backup.py', import.meta.url));
  const data = JSON.parse(execFileSync('python3', ['-c', `
import importlib.util, json, sys
s = importlib.util.spec_from_file_location('backup', sys.argv[1]); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
scope = json.loads(sys.argv[2]); fp = m.fingerprint([['33333333-3333-4333-8333-333333333333', 'text', 1767225600000]])
print(json.dumps([fp, m.make_proof(scope, fp, 'a'*64, 1800000000000, 'a'*48)]))
`, script, JSON.stringify(Object.values(scope))], { encoding: 'utf8' }));
  const f = fixture();
  assert.equal(data[0], reset.ownerTestSessionFingerprint([f.initial]));
  assert.equal(data[1], f.proof);
});

test('group membership and malformed group responses fail closed', async () => {
  let body: unknown = { groups: [{ members: [{ instance_id: scope.instanceId }] }] };
  const client = new ErosEngineClient({ baseUrl: 'http://localhost:8080', jwtSecret: secret,
    fetchImpl: (async (url: any, options: any) => {
      assert.equal(String(url), 'http://localhost:8080/v2/comp/groups');
      assert.equal(options.method, 'GET');
      return Response.json(body);
    }) as typeof fetch });
  assert.equal(await client.hasInstanceGroupMembership(scope.erosUserId, scope.instanceId), true);
  body = { groups: [] };
  assert.equal(await client.hasInstanceGroupMembership(scope.erosUserId, scope.instanceId), false);
  body = { groups: [{ members: [{}] }] };
  await assert.rejects(client.hasInstanceGroupMembership(scope.erosUserId, scope.instanceId));
});

test('active group membership blocks archive', async () => {
  const f = fixture();
  f.eros.hasInstanceGroupMembership = async () => true;
  await assert.rejects(reset.archiveOwnerTestRelationship(f.db, f.eros, scope, f.requestId, f.proof, secret, f.now), /GROUP_ACTIVE/);
  assert.equal(f.calls, 0);
  assert.equal(f.context.has('owner_a:creator_a'), true);
});

test('concurrent exact reset requests archive only once', async () => {
  const f = fixture();
  const run = () => reset.archiveOwnerTestRelationship(f.db, f.eros, scope, f.requestId, f.proof, secret, f.now);
  await Promise.all([run(), run(), run()]);
  assert.equal(f.calls, 1);
});

test('an uncertain archive with live sessions cannot be dispatched a second time', async () => {
  const f = fixture();
  f.setFailBeforeArchive();
  await assert.rejects(reset.archiveOwnerTestRelationship(f.db, f.eros, scope, f.requestId, f.proof, secret, f.now), /network/);
  const retry = await reset.archiveOwnerTestRelationship(f.db, f.eros, scope, f.requestId, f.proof, secret, f.now + 900_000);
  assert.equal(retry.status, 'pending');
  assert.equal(f.calls, 1);
});


test('only an exact terminal ghost with settled finances can release an old send fence', async () => {
  const client = '44444444-4444-4444-8444-444444444444';
  const sessionId = '55555555-5555-4555-8555-555555555555';
  const row: any = { id: 'marker', entityId: client, metadataJson: { state: 'DISPATCHED', erosUserId: scope.erosUserId, sessionId } };
  let status = 'RELEASED', turn: any = { status: 'ghosted' }, writes = 0;
  const db: any = {
    productEvent: { findMany: async () => [row], findFirst: async () => row,
      updateMany: async ({ data }: any) => { writes++; Object.assign(row, data); return { count: 1 }; } },
    pointsReservation: { findUnique: async () => ({ status, responseId: null, leaseToken: null }) },
    referralExchangeIntent: { count: async () => 0 }, creatorRevenueIntent: { count: async () => 0 },
    creatorRevenueActivity: { count: async () => 0 }, $queryRaw: async () => [],
    $transaction: async (fn: any) => fn(db),
  };
  const eros: any = { sessions: async () => [{ sessionId, instanceId: scope.instanceId, channel: 'text' }],
    history: async () => ({ messages: [{ role: 'user', client_msg_id: client, turn }] }) };
  status = 'RESERVED';
  await reset.reconcileOwnerTestGhostSends(db, eros, scope); assert.equal(writes, 0);
  status = 'RELEASED'; turn = { status: 'ghosted', mergedInto: 'another' };
  await reset.reconcileOwnerTestGhostSends(db, eros, scope); assert.equal(writes, 0);
  turn = { status: 'ghosted' };
  await reset.reconcileOwnerTestGhostSends(db, eros, scope); assert.equal(writes, 1);
  assert.equal(row.metadataJson.state, 'RECONCILED_GHOST');
});
