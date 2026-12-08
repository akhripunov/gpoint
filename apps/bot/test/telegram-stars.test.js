import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allowedTelegramUpdates,
  answerTelegramStarsPreCheckout,
  telegramStarsPaymentPayload,
} from '../src/telegram-stars.js';

test('payment update is added without replacing current Bot update types', () => {
  assert.deepEqual(allowedTelegramUpdates(['message', 'channel_post']), ['message', 'channel_post', 'pre_checkout_query']);
  assert.deepEqual(allowedTelegramUpdates(['pre_checkout_query', 'message']), ['pre_checkout_query', 'message']);
});

test('pre-checkout is approved only by the authenticated Core API and fails closed on timeout/error', async () => {
  const sent = [];
  let answered;
  const approved = await answerTelegramStarsPreCheckout({
    updateId: 9,
    query: { id: 'query-1', from: { id: 42 }, currency: 'XTR', total_amount: 7, invoice_payload: 'payload' },
    url: 'https://gpoint.one/api/internal/telegram/stars/pre-checkout',
    secret: 'test-secret',
    fetchImpl: async (url, init) => { sent.push({ url, init }); return new Response(JSON.stringify({ ok: true }), { status: 200 }); },
    answer: async (ok, errorMessage) => { answered = { ok, errorMessage }; },
    timeoutMs: 2000,
  });
  assert.equal(approved, true);
  assert.deepEqual(answered, { ok: true, errorMessage: undefined });
  assert.equal(sent[0].init.headers['x-telegram-webhook-secret'], 'test-secret');
  assert.deepEqual(JSON.parse(sent[0].init.body), { updateId: 9, query: { id: 'query-1', telegramUserId: '42', currency: 'XTR', totalAmount: 7, invoicePayload: 'payload' } });

  let failedAnswer;
  const failed = await answerTelegramStarsPreCheckout({
    updateId: 10, query: { id: 'query-2', from: { id: 42 }, currency: 'XTR', total_amount: 7, invoice_payload: 'payload' },
    url: 'https://gpoint.one/api/internal/telegram/stars/pre-checkout', secret: 'test-secret',
    fetchImpl: async () => { throw new Error('network'); }, answer: async ok => { failedAnswer = ok; }, timeoutMs: 2000,
  });
  assert.equal(failed, false);
  assert.equal(failedAnswer, false);
});

test('successful payment forwarding includes only the Bot API payment proof fields', () => {
  assert.deepEqual(telegramStarsPaymentPayload(11, {
    from: { id: 42 }, successful_payment: {
      invoice_payload: 'payload', currency: 'XTR', total_amount: 7,
      telegram_payment_charge_id: 'charge-1', provider_payment_charge_id: 'provider-1',
    },
  }), {
    updateId: 11,
    telegramUserId: '42',
    payment: { invoicePayload: 'payload', currency: 'XTR', totalAmount: 7, telegramPaymentChargeId: 'charge-1' },
  });
});
