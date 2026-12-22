import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
after(async () => { await prisma.$disconnect(); });

test('Eros read states reconcile exact ULID and UUID pairs only within the same conversation', async () => {
  const { recordErosAssistantMessage, syncErosAssistantMessageStates, markErosAssistantMessagesReadThrough, unreadErosAssistantCounts } = await import('../src/eros-adapter.js');
  const stamp = BigInt(Date.now()) * 1000n;
  const [a, b] = await Promise.all([prisma.user.create({ data: { telegramUserId: stamp + 1n } }), prisma.user.create({ data: { telegramUserId: stamp + 2n } })]);
  const [c, d] = await Promise.all([prisma.creator.create({ data: { displayName: 'ME104 A', slug: 'me104-a-' + stamp } }), prisma.creator.create({ data: { displayName: 'ME104 B', slug: 'me104-b-' + stamp } })]);
  const userId = a.id, otherUserId = b.id, creatorId = c.id, otherId = d.id;
  const sessionId = '7f43ff08-7bf9-5647-9dc2-bb4a46f8edc1';
  const otherSession = '7f43ff08-7bf9-5647-9dc2-bb4a46f8edc2';
  const ulid = '01ARZ3NDEKTSV4RRFFQ69G5FAV', uuid = '01563e3a-b5d3-d676-4c61-efb99302bd5b';
  const laterUlid = '01ARZ3NDEKTSV4RRFFQ69G5FAW', laterUuid = '01563e3a-b5d3-d676-4c61-efb99302bd5c';
  const readUlid = '01ARZ3NDEKTSV4RRFFQ69G5FAY', readUuid = '01563e3a-b5d3-d676-4c61-efb99302bd5e';
  const unrelated = '01ARZ3NDEKTSV4RRFFQ69G5FAX';
  const readAt = new Date('2026-10-23T09:00:00.000Z');
  const scope = { userId, creatorId, sessionId };
  const others = [{ ...scope, userId: otherUserId }, { ...scope, creatorId: otherId }, { ...scope, sessionId: otherSession }];
  const msg = (id: string) => ({ id, role: 'assistant', content: '', sent_at: '2026-10-22T08:00:00.000Z' });
  try {
    await prisma.erosAssistantMessageState.createMany({ data: [
      { ...scope, messageId: ulid, readAt }, { ...scope, messageId: uuid, readAt: null },
      { ...scope, messageId: laterUlid, readAt: null }, { ...scope, messageId: unrelated, readAt: null },
      { ...scope, messageId: readUlid, readAt: null }, { ...scope, messageId: readUuid, readAt },
      ...others.map(x => ({ ...x, messageId: ulid, readAt: null })),
    ] });
    await Promise.all([
      syncErosAssistantMessageStates(prisma, userId, creatorId, sessionId, [msg(uuid), msg(readUuid)]),
      syncErosAssistantMessageStates(prisma, userId, creatorId, sessionId, [msg(uuid), msg(readUuid)]),
    ]);
    await syncErosAssistantMessageStates(prisma, userId, creatorId, sessionId, [msg(uuid)]);
    let rows = await prisma.erosAssistantMessageState.findMany({ where: scope });
    assert.equal(rows.find(x => x.messageId === ulid), undefined);
    assert.equal(rows.find(x => x.messageId === uuid)?.readAt?.toISOString(), readAt.toISOString());
    assert.equal(rows.find(x => x.messageId === readUuid)?.readAt?.toISOString(), readAt.toISOString());
    assert.equal(rows.find(x => x.messageId === readUlid), undefined);
    assert.equal(rows.find(x => x.messageId === unrelated)?.readAt, null);
    const history = { async history(_u: string, _s: string, _limit = 50, before?: string, around?: string) {
      const messages = [msg(uuid), msg(laterUuid)];
      if (around) return { messages: messages.filter(x => x.id === around), total: 1 };
      const end = messages.findIndex(x => x.id === before);
      assert.ok(end >= 0); return { messages: messages.slice(0, end), total: end };
    } };
    const result = await markErosAssistantMessagesReadThrough(prisma, history, userId, creatorId, sessionId, 'eros-user', uuid, 'integration-read-cursor-secret-at-least-32-bytes');
    assert.equal(result.complete, true);
    // A Mini App still holding an older SSE identifier can acknowledge the same
    // history anchor without changing the boundary returned to that client.
    const oldClientResult = await markErosAssistantMessagesReadThrough(prisma, history, userId, creatorId, sessionId, 'eros-user', ulid, 'integration-read-cursor-secret-at-least-32-bytes');
    assert.equal(oldClientResult.throughMessageId, ulid);
    assert.equal(oldClientResult.complete, true);
    await syncErosAssistantMessageStates(prisma, userId, creatorId, sessionId, [msg(laterUuid)]);
    await recordErosAssistantMessage(prisma, userId, creatorId, sessionId, laterUlid);
    rows = await prisma.erosAssistantMessageState.findMany({ where: scope });
    assert.equal(rows.find(x => x.messageId === laterUuid)?.readAt, null);
    assert.equal(rows.some(x => x.messageId === laterUlid), false);
    assert.equal((await unreadErosAssistantCounts(prisma, userId, [{ creatorId, sessionId }])).get(sessionId), 2);
    for (const other of others) assert.equal((await prisma.erosAssistantMessageState.findUnique({ where: { userId_creatorId_sessionId_messageId: { ...other, messageId: ulid } } }))?.readAt, null);
  } finally {
    await prisma.creator.deleteMany({ where: { id: { in: [c.id, d.id] } } });
    await prisma.user.deleteMany({ where: { id: { in: [a.id, b.id] } } });
  }
});
