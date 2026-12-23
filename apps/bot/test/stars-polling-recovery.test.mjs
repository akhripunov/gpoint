import test from 'node:test';
import assert from 'node:assert/strict';
import { Bot } from 'grammy';

// Exercise grammY's actual polling offset behavior without contacting Telegram.
test('failed payment proof does not confirm the update offset', async () => {
  const bot = new Bot('synthetic', { botInfo: { id: 1, is_bot: true, first_name: 'Test', username: 'test_bot', can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false } });
  const calls = [];
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    if (method === 'deleteWebhook') return { ok: true, result: true };
    if (method === 'getUpdates') return { ok: true, result: [{ update_id: 17, message: { message_id: 1, date: 1, chat: { id: 1, type: 'private' }, from: { id: 1, is_bot: false, first_name: 'Test' }, successful_payment: { currency: 'XTR', total_amount: 240, invoice_payload: 'premium_test', telegram_payment_charge_id: 'charge', provider_payment_charge_id: '' } } }] };
    throw Error('unexpected API call');
  });
  bot.on('message:successful_payment', () => { throw Error('STARS_PROOF_DELIVERY_FAILED'); });
  bot.catch(error => { throw error; });
  await assert.rejects(bot.start(), /error|failed|STARS_PROOF/i);
  assert.equal(calls.filter(c => c.method === 'getUpdates').length, 1);
  assert.ok(calls.filter(c => c.method === 'getUpdates').every(c => (c.payload.offset ?? 0) <= 17));
});

test('failed channel membership proof does not confirm the update offset', async () => {
  const bot = new Bot('synthetic', { botInfo: { id: 1, is_bot: true, first_name: 'Test', username: 'test_bot', can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false } });
  const calls = [];
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    if (method === 'deleteWebhook') return { ok: true, result: true };
    if (method === 'getUpdates') return { ok: true, result: [{ update_id: 17, my_chat_member: { chat: { id: -1001, type: 'channel', title: 'Test' }, from: { id: 2, is_bot: false, first_name: 'Test' }, date: 1, old_chat_member: { status: 'left', user: { id: 1, is_bot: true, first_name: 'Test' } }, new_chat_member: { status: 'administrator', user: { id: 1, is_bot: true, first_name: 'Test' } } } }] };
    throw Error('unexpected API call');
  });
  bot.on('my_chat_member', () => { throw Error('TELEGRAM_CHANNEL_PROOF_DELIVERY_FAILED'); });
  bot.catch(error => { throw error; });
  await assert.rejects(bot.start(), /error|failed|TELEGRAM_CHANNEL_PROOF/i);
  assert.equal(calls.filter(c => c.method === 'getUpdates').length, 1);
  assert.ok(calls.filter(c => c.method === 'getUpdates').every(c => (c.payload.offset ?? 0) <= 17));
});
