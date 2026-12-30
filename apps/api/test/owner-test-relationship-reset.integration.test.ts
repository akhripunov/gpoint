import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { archiveOwnerTestRelationship, beginOwnerTestSend, finishOwnerTestSend, ownerTestSessionFingerprint,
  signOwnerTestBackupProof } from '../src/owner-test-relationship-reset.js';

const url = new URL(process.env.DATABASE_URL ?? 'invalid:');
if (process.env.NODE_ENV !== 'test' || url.hostname !== '127.0.0.1' || !url.pathname.endsWith('_test')) {
  throw Error('Dedicated local test database required');
}

test('published owner reset serializes sends and preserves other relationships and Points', async () => {
  const db = new PrismaClient();
  const tag = randomUUID();
  const user = await db.user.create({ data: { telegramUserId: BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000)) } });
  const creator = await db.creator.create({ data: { slug: 'reset-' + tag, displayName: 'Fixture' } });
  const scope = { ownerUserId: user.id, creatorId: creator.id, erosUserId: randomUUID(), instanceId: randomUUID() };
  const session = { sessionId: randomUUID(), instanceId: scope.instanceId, channel: 'text' as const, lastActiveAt: new Date().toISOString() };
  const secret = 'fixture-only-'.repeat(4);
  const proof = signOwnerTestBackupProof(scope, 'a'.repeat(64), ownerTestSessionFingerprint([session]), Date.now(), secret);
  let live = true;
  let archives = 0;
  const eros = {
    sessions: async () => live ? [session] : [],
    hasInstanceGroupMembership: async () => false,
    archiveSessions: async () => { archives++; live = false; },
  };
  try {
    await db.erosRelationshipMapping.create({ data: { userId: user.id, creatorId: creator.id, instanceId: scope.instanceId } });
    await db.contentAwarenessConversation.create({ data: { userId: user.id, creatorId: creator.id, postId: 'old-post' } });
    await db.contentAwarenessConversation.create({ data: { userId: user.id, creatorId: 'unrelated-fixture', postId: 'other-post' } });
    const requestId = randomUUID();
    const marker = await beginOwnerTestSend(db, scope, JSON.stringify([{ ownerUserId: user.id, creatorId: creator.id }]));
    await assert.rejects(archiveOwnerTestRelationship(db, eros, scope, requestId, proof, secret), /PENDING/);
    await finishOwnerTestSend(db, marker);
    const messageId = randomUUID();
    await db.pointsReservation.create({ data: { userId: user.id, creatorId: creator.id, clientMessageId: messageId,
      payloadHash: 'fixture', dayKey: '2026-12-30', dailyAmount: 1, allocations: [], status: 'RESERVED' } });
    await assert.rejects(archiveOwnerTestRelationship(db, eros, scope, requestId, proof, secret), /PENDING/);
    await db.pointsReservation.update({ where: { userId_clientMessageId: { userId: user.id, clientMessageId: messageId } }, data: { status: 'RELEASED' } });
    await Promise.all(Array.from({ length: 3 }, () => archiveOwnerTestRelationship(db, eros, scope, requestId, proof, secret)));
    assert.equal(archives, 1);
    assert.equal(await db.contentAwarenessConversation.count({ where: { userId: user.id, creatorId: creator.id } }), 0);
    assert.equal((await db.contentAwarenessConversation.findUniqueOrThrow({ where: { userId_creatorId: { userId: user.id, creatorId: 'unrelated-fixture' } } })).postId, 'other-post');
    assert.equal((await db.pointsReservation.findUniqueOrThrow({ where: { userId_clientMessageId: { userId: user.id, clientMessageId: messageId } } })).status, 'RELEASED');
    live = true;
    await archiveOwnerTestRelationship(db, eros, scope, requestId, proof, secret);
    assert.equal(archives, 1);
  } finally {
    await db.productEvent.deleteMany({ where: { userId: user.id } });
    await db.contentAwarenessConversation.deleteMany({ where: { userId: user.id } });
    await db.pointsReservation.deleteMany({ where: { userId: user.id } });
    await db.erosRelationshipMapping.deleteMany({ where: { userId: user.id } });
    await db.creator.delete({ where: { id: creator.id } });
    await db.user.delete({ where: { id: user.id } });
    await db.$disconnect();
  }
});
