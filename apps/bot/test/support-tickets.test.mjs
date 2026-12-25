import test from 'node:test';
import assert from 'node:assert/strict';
import { registerSupportTickets, supportTicketsConfigured } from '../src/support-tickets.ts';

const env = { GPOINT_SUPPORT_ENABLED: 'true', GPOINT_SUPPORT_BOT_TOKEN: 'support-fixture',
  TELEGRAM_BOT_TOKEN: 'main-fixture', GPOINT_SUPPORT_GROUP_ID: '-100123', GPOINT_SUPPORT_OPERATOR_IDS: '42, 43' };

test('support requires a separate bot and explicit operator and group configuration', () => {
  assert.equal(supportTicketsConfigured(env), true);
  assert.equal(supportTicketsConfigured({ ...env, TELEGRAM_BOT_TOKEN: 'support-fixture' }), false);
  assert.equal(supportTicketsConfigured({ ...env, GPOINT_SUPPORT_BOT_TOKEN: '' }), false);
  assert.equal(supportTicketsConfigured({ ...env, GPOINT_SUPPORT_OPERATOR_IDS: '42,invalid' }), false);
  assert.equal(supportTicketsConfigured({ ...env, GPOINT_SUPPORT_ENABLED: 'false' }), false);
});

test('dedicated bot forwards private text and topic replies to the protected API', async () => {
  const handlers = new Map(), requests = [], replies = [];
  const bot = { command: (name, fn) => handlers.set(name, fn), on: (name, fn) => handlers.set(name, fn) };
  assert.equal(registerSupportTickets(bot, { env, url: 'https://example.test/api/internal/telegram/support', secret: 'fixture' }), true);
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    requests.push({ url, init, body: JSON.parse(init.body) });
    return { ok: true, json: async () => ({ status: 'ACCEPTED', opened: true }) };
  };
  const ctx = { chat: { id: 123, type: 'private' }, from: { id: 123 },
    message: { message_id: 7, text: 'Question' }, reply: async text => replies.push(text) };
  try {
    await handlers.get('message:text')(ctx, () => assert.fail('unexpected next'));
    assert.equal(requests[0].body.action, 'MESSAGE');
    assert.equal(requests[0].body.senderId, '123');
    assert.equal(new Headers(requests[0].init.headers).get('x-telegram-webhook-secret'), 'fixture');
    assert.equal(replies.length, 1);
    await handlers.get('message:text')({ ...ctx, chat: { id: -100123, type: 'supergroup' },
      from: { id: 42 }, message: { message_id: 8, message_thread_id: 55, text: 'Answer' } }, () => assert.fail());
    assert.equal(requests[1].body.topicId, 55);
    await handlers.get('close')({ ...ctx, chat: { id: -100123, type: 'supergroup' },
      from: { id: 42 }, message: { message_id: 9, message_thread_id: 55 } });
    assert.equal(requests[2].body.action, 'CLOSE');
    await handlers.get('message:text')({ ...ctx, from: { id: 123, is_bot: true } }, () => assert.fail());
    assert.equal(requests.length, 3);
  } finally { globalThis.fetch = original; }
});
