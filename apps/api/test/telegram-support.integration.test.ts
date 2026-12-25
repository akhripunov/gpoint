import test from 'node:test';
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { processSupportEvent, recoverSupportMessages, supportConfiguration, TelegramSupportController } from '../src/telegram-support.js';

const url = (() => { try { return new URL(process.env.DATABASE_URL ?? ''); } catch { return null; } })();
if (process.env.NODE_ENV !== 'test' || !url || !['127.0.0.1','localhost','[::1]'].includes(url.hostname)
  || !(url.pathname.endsWith('_test') || (process.env.CI === 'true' && url.hostname === '127.0.0.1'
    && url.pathname === '/gpoint' && url.username === 'gpoint' && url.password === 'gpoint_dev_only')))
  throw Error('Disposable local test database required');

test('support tickets isolate users and operators, deduplicate and preserve delivery history', async () => {
  const db = new PrismaClient();
  const base = randomInt(100000000, 900000000);
  const user = String(base), other = String(base + 1), operator = String(base + 2);
  const group = '-' + String(base + 3);
  const env = { GPOINT_SUPPORT_ENABLED: 'true', GPOINT_SUPPORT_BOT_TOKEN: 'test-fixture', GPOINT_SUPPORT_GROUP_ID: group, GPOINT_SUPPORT_OPERATOR_IDS: operator };
  const calls: Array<{method: string; body: Record<string, unknown>}> = [];
  let topic = 100;
  const call = async (method: string, body: Record<string, unknown>) => {
    calls.push({ method, body });
    return method === 'createForumTopic' ? { message_thread_id: ++topic } : { message_id: calls.length };
  };
  const privateEvent = (id: string, messageId: number, action: 'OPEN' | 'PAYMENT' | 'MESSAGE', text?: string) =>
    ({ chatType: 'private', chatId: id, senderId: id, messageId, action, text });
  const groupEvent = (senderId: string, messageId: number, action: 'MESSAGE' | 'CLOSE', topicId = 101) =>
    ({ chatType: 'supergroup', chatId: group, senderId, messageId, action, topicId, text: action === 'MESSAGE' ? 'Ответ' : undefined });
  try {
    assert.equal(supportConfiguration({ ...env, GPOINT_SUPPORT_OPERATOR_IDS: 'invalid' }), null);
    await assert.rejects(processSupportEvent(db, privateEvent(user, 1, 'OPEN'), call, {}));
    await assert.rejects(new TelegramSupportController().ingest({}, privateEvent(user, 1, 'OPEN')));
    assert.equal((await processSupportEvent(db, privateEvent(user, 1, 'MESSAGE'), call, env)).status, 'IGNORED');
    const opened = await processSupportEvent(db, privateEvent(user, 2, 'PAYMENT', 'Возврат'), call, env);
    assert.equal(opened.status, 'ACCEPTED');
    assert.equal(calls.filter(c => c.method === 'createForumTopic').length, 1);
    assert.equal((await processSupportEvent(db, privateEvent(user, 2, 'PAYMENT', 'Возврат'), call, env)).status, 'ACCEPTED');
    assert.equal(calls.filter(c => c.method === 'sendMessage').length, 1);
    assert.equal((await processSupportEvent(db, privateEvent(user, 3, 'MESSAGE', 'Детали'), call, env)).status, 'ACCEPTED');
    assert.equal((await processSupportEvent(db, groupEvent(other, 20, 'MESSAGE'), call, env)).status, 'IGNORED');
    assert.equal((await processSupportEvent(db, { ...groupEvent(operator, 21, 'MESSAGE'), chatId: '-12345' }, call, env)).status, 'IGNORED');
    assert.equal((await processSupportEvent(db, groupEvent(operator, 22, 'MESSAGE', 999), call, env)).status, 'IGNORED');
    assert.equal((await processSupportEvent(db, groupEvent(operator, 23, 'MESSAGE'), call, env)).status, 'ACCEPTED');
    assert.deepEqual(calls.at(-1)?.body, { chat_id: user, text: 'Поддержка:\nОтвет' });
    assert.equal((await processSupportEvent(db, groupEvent(operator, 23, 'MESSAGE'), call, env)).status, 'ACCEPTED');
    assert.equal((await processSupportEvent(db, groupEvent(operator, 24, 'CLOSE'), call, env)).status, 'ACCEPTED');
    assert.equal((await processSupportEvent(db, groupEvent(operator, 24, 'CLOSE'), call, env)).status, 'DUPLICATE');
    assert.equal((await processSupportEvent(db, privateEvent(user, 4, 'OPEN'), call, env)).status, 'ACCEPTED');
    assert.equal((await db.telegramSupportTicket.findMany({ where: { telegramUserId: user } })).length, 2);
    assert.equal((await processSupportEvent(db, privateEvent(other, 1, 'MESSAGE', 'Здравствуйте'), call, env)).status, 'ACCEPTED');
    assert.equal((await db.telegramSupportTicket.findMany({ where: { telegramUserId: other } })).length, 1);
  } finally {
    const tickets = await db.telegramSupportTicket.findMany({ where: { groupId: group }, select: { id: true } });
    await db.telegramSupportMessage.deleteMany({ where: { ticketId: { in: tickets.map(t => t.id) } } });
    await db.telegramSupportTicket.deleteMany({ where: { groupId: group } });
    await db.$disconnect();
  }
});

test('ambiguous Telegram effects are quarantined and never automatically repeated', async () => {
  const db = new PrismaClient();
  const id = String(randomInt(100000000, 900000000));
  const group = '-' + String(randomInt(100000000, 900000000));
  const env = { GPOINT_SUPPORT_ENABLED: 'true', GPOINT_SUPPORT_BOT_TOKEN: 'test-fixture', GPOINT_SUPPORT_GROUP_ID: group, GPOINT_SUPPORT_OPERATOR_IDS: '12345' };
  const event = { chatType: 'private', chatId: id, senderId: id, messageId: 1, action: 'OPEN' as const };
  let count = 0;
  const fail = async () => { count++; throw Error('timeout'); };
  try {
    assert.equal((await processSupportEvent(db, event, fail, env)).status, 'NEEDS_REVIEW');
    assert.equal((await processSupportEvent(db, event, fail, env)).status, 'NEEDS_REVIEW');
    assert.equal(count, 1);
    const ticket = await db.telegramSupportTicket.findFirstOrThrow({ where: { groupId: group } });
    assert.equal(ticket.topicState, 'UNKNOWN');
    await db.telegramSupportTicket.update({ where: { id: ticket.id }, data: { topicState: 'READY', topicId: 987 } });
    const old = { GPOINT_SUPPORT_BOT_TOKEN: process.env.GPOINT_SUPPORT_BOT_TOKEN, GPOINT_SUPPORT_ENABLED: process.env.GPOINT_SUPPORT_ENABLED, GPOINT_SUPPORT_GROUP_ID: process.env.GPOINT_SUPPORT_GROUP_ID, GPOINT_SUPPORT_OPERATOR_IDS: process.env.GPOINT_SUPPORT_OPERATOR_IDS };
    Object.assign(process.env, env);
    try {
      await recoverSupportMessages(db, fail);
      await recoverSupportMessages(db, fail);
      assert.equal(count, 2);
      assert.equal((await db.telegramSupportMessage.findFirstOrThrow({ where: { ticketId: ticket.id } })).deliveryState, 'UNKNOWN');
    } finally {
      for (const [k,v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
  } finally {
    const tickets = await db.telegramSupportTicket.findMany({ where: { groupId: group }, select: { id: true } });
    await db.telegramSupportMessage.deleteMany({ where: { ticketId: { in: tickets.map(t => t.id) } } });
    await db.telegramSupportTicket.deleteMany({ where: { groupId: group } });
    await db.$disconnect();
  }
});
