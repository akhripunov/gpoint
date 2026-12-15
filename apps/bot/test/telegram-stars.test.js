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

test('successful payment forwarding retries boundedly with the same proof after a lost response', async () => {
  const requests = [];
  const result = await (await import('../src/telegram-stars.js')).forwardTelegramStarsPayment({
    updateId: 12,
    message: { from: { id: 42 }, successful_payment: { invoice_payload: 'payload', currency: 'XTR', total_amount: 7, telegram_payment_charge_id: 'charge-1' } },
    url: 'https://gpoint.one/api/telegram-stars/internal/successful-payment', secret: 'test-secret',
    retryDelayMs: 0,
    fetchImpl: async (url, init) => {
      requests.push(JSON.parse(init.body));
      if (requests.length === 1) throw new Error('response lost after server commit');
      return new Response(JSON.stringify({ status: 'PAID', duplicate: true }), { status: 200 });
    },
  });
  assert.equal(result, true);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], requests[1]);
});

test('successful payment forwarding stops after bounded timeout/retry and signals recovery', async () => {
  let requests = 0;
  const result = await (await import('../src/telegram-stars.js')).forwardTelegramStarsPayment({
    updateId: 13,
    message: { from: { id: 42 }, successful_payment: { invoice_payload: 'payload', currency: 'XTR', total_amount: 7, telegram_payment_charge_id: 'charge-2' } },
    url: 'https://gpoint.one/api/telegram-stars/internal/successful-payment', secret: 'test-secret',
    retries: 2, retryDelayMs: 0, timeoutMs: 15,
    fetchImpl: async (_url, init) => { requests += 1; await new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })); },
  });
  assert.equal(result, false);
  assert.equal(requests, 2);
});

test('test bot recovery paginates Telegram transactions and submits only invoice payments', async () => {
  const requests = [];
  const posted = [];
  const pages = [
    { transactions: [{ id: 'charge-a', date: 1_765_200_000, amount: 7, source: { type: 'user', transaction_type: 'invoice_payment', invoice_payload: 'payload-a', user: { id: 42 } } }] },
    { transactions: [{ id: 'outgoing', date: 1_765_200_001, amount: 7, receiver: { type: 'user', user: { id: 42 } } }] },
    { transactions: [] },
  ];
  const result = await (await import('../src/telegram-stars.js')).reconcileTelegramStarsTransactions({
    getTransactions: async options => { requests.push(options); return pages.shift(); },
    submitTransaction: async transaction => { posted.push(transaction.id); return true; },
    limit: 1, maxPages: 5,
  });
  assert.deepEqual(requests, [{ limit: 1, offset: 0 }, { limit: 1, offset: 1 }, { limit: 1, offset: 2 }]);
  assert.deepEqual(posted, ['charge-a']);
  assert.deepEqual(result, { scanned: 2, submitted: 1, unmatched: 0, failed: 0, complete: true, nextOffset: 0 });
});

test('test bot recovery also submits invoice refunds', async () => {
  const { reconcileTelegramStarsTransactions } = await import('../src/telegram-stars.js');
  const refund = { id: 'charge-a', date: 1765200000, amount: 100,
    receiver: { type: 'user', transaction_type: 'invoice_payment', user: { id: 42 } } };
  const posted = [];
  const result = await reconcileTelegramStarsTransactions({
    getTransactions: async () => ({ transactions: [refund] }),
    submitTransaction: async transaction => { posted.push(transaction); return true; },
  });
  assert.deepEqual(posted, [refund]);
  assert.equal(result.submitted, 1);
});

test('test invoice command accepts only private-chat invoices from the protected Core API', async () => {
  const helper = (await import('../src/telegram-stars.js')).createTelegramStarsTestInvoice;
  let sent;
  const invoice = await helper({
    chatType: 'private', telegramUserId: 42, url: 'http://127.0.0.1:3000/api/telegram-stars/internal/test-invoice', secret: 'test-secret',
    fetchImpl: async (url, init) => { sent = { url, init }; return Response.json({ invoiceUrl: 'https://t.me/testbot?start=invoice' }); },
  });
  assert.equal(invoice, 'https://t.me/testbot?start=invoice');
  assert.equal(JSON.parse(sent.init.body).telegramUserId, '42');
  assert.equal(sent.init.headers['x-telegram-webhook-secret'], 'test-secret');
  assert.equal(await helper({ chatType: 'group', telegramUserId: 42, url: 'http://127.0.0.1/x', secret: 'test-secret' }), null);
});

test('test Bot recovery reports transactions it could not durably submit', async () => {
  const result = await (await import('../src/telegram-stars.js')).reconcileTelegramStarsTransactions({
    getTransactions: async () => ({ transactions: [{ id: 'charge-a', date: 1_765_200_000, amount: 1, source: { type: 'user', transaction_type: 'invoice_payment' } }] }),
    submitTransaction: async () => false,
    limit: 10, maxPages: 1,
  });
  assert.deepEqual(result, { scanned: 1, submitted: 0, unmatched: 0, failed: 1, complete: false, nextOffset: 0 });
});

test('bounded Telegram recovery resumes at the next page across cycles', async () => {
  const requests = [];
  const first = await (await import('../src/telegram-stars.js')).reconcileTelegramStarsTransactions({
    getTransactions: async options => { requests.push(options); return { transactions: [{ id: 'charge-a', date: 1_765_200_000, amount: 1, source: { type: 'user', transaction_type: 'invoice_payment' } }] }; },
    submitTransaction: async () => true, offset: 0, limit: 1, maxPages: 1,
  });
  const second = await (await import('../src/telegram-stars.js')).reconcileTelegramStarsTransactions({
    getTransactions: async options => { requests.push(options); return { transactions: [] }; },
    submitTransaction: async () => true, offset: first.nextOffset, limit: 1, maxPages: 1,
  });
  assert.deepEqual(requests, [{ limit: 1, offset: 0 }, { limit: 1, offset: 1 }]);
  assert.deepEqual(first, { scanned: 1, submitted: 1, unmatched: 0, failed: 0, complete: false, nextOffset: 1 });
  assert.deepEqual(second, { scanned: 0, submitted: 0, unmatched: 0, failed: 0, complete: true, nextOffset: 0 });
});

test('unmatched transaction response is not counted as recovered and does not pin the scan', async () => {
  const result = await (await import('../src/telegram-stars.js')).reconcileTelegramStarsTransactions({
    getTransactions: async () => ({ transactions: [{ id: 'other-invoice', date: 1_765_200_000, amount: 1, source: { type: 'user', transaction_type: 'invoice_payment', invoice_payload: 'not-ours', user: { id: 42 } } }] }),
    submitTransaction: async () => 'unmatched',
    limit: 10, maxPages: 1,
  });
  assert.deepEqual(result, { scanned: 1, submitted: 0, unmatched: 1, failed: 0, complete: true, nextOffset: 0 });
});

test('transaction submitter requires a durable matched response', async () => {
  const submit = (await import('../src/telegram-stars.js')).submitTelegramStarsTransaction;
  const transaction = { id: 'charge-1', date: 1_765_200_000, amount: 1, source: { type: 'user', transaction_type: 'invoice_payment', invoice_payload: 'payload', user: { id: 42 } } };
  const options = { transaction, url: 'http://127.0.0.1:3000/api/telegram-stars/internal/reconcile-transaction', secret: 'test-secret', retries: 1 };
  assert.equal(await submit({ ...options, fetchImpl: async () => Response.json({ matched: true, status: 'PAID' }) }), true);
  assert.equal(await submit({ ...options, fetchImpl: async () => Response.json({ matched: false }) }), 'unmatched');
  assert.equal(await submit({ ...options, fetchImpl: async () => Response.json({ status: 'PAID' }) }), false);
});
