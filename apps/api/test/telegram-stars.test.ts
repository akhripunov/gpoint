import test from 'node:test';
import assert from 'node:assert/strict';
import {
  telegramStarsTestMode,
  telegramStarsTestUserAllowed,
  parseTelegramStarsAmount,
  validateTelegramStarsPreCheckout,
  validateTelegramStarsSuccessfulPayment,
  classifyTelegramStarTransaction,
  buildTelegramStarsInvoiceRequest,
  parseTelegramStarsActivityLimit,
  parseTelegramStarsActivityCursor,
  telegramStarsActivityPage,
} from '../src/telegram-stars.js';

const pending = {
  invoicePayload: 'server-generated-payload',
  payerTelegramUserId: 424242n,
  expectedAmountStars: 7,
  currency: 'XTR',
  status: 'PENDING',
  telegramPaymentChargeId: null,
  telegramPreCheckoutQueryId: null,
};

test('Telegram Stars test mode is opt-in and impossible in production', () => {
  const isolated = { NODE_ENV: 'test', GPOINT_TELEGRAM_STARS_TEST_MODE: 'true', DATABASE_URL: 'postgresql://test:test@127.0.0.1:55476/gpoint_test' };
  assert.equal(telegramStarsTestMode(isolated), true);
  assert.equal(telegramStarsTestMode({ ...isolated, NODE_ENV: 'production' }), false);
  assert.equal(telegramStarsTestMode({ NODE_ENV: 'development', GPOINT_TELEGRAM_STARS_TEST_MODE: 'true' }), false);
  assert.equal(telegramStarsTestMode({ ...isolated, DATABASE_URL: 'postgresql://test:test@db.internal/gpoint_test' }), false);
  assert.equal(telegramStarsTestMode({ ...isolated, DATABASE_URL: 'postgresql://test:test@127.0.0.1/gpoint' }), false);
  assert.equal(telegramStarsTestMode({ ...isolated, GPOINT_TELEGRAM_STARS_TEST_MODE: 'false' }), false);
});

test('test mode accepts only explicitly allowlisted Telegram test accounts', () => {
  const env = { NODE_ENV: 'test', GPOINT_TELEGRAM_STARS_TEST_MODE: 'true', GPOINT_TELEGRAM_STARS_TEST_USER_IDS: '42, 84, nope' };
  assert.equal(telegramStarsTestUserAllowed('42', env), true);
  assert.equal(telegramStarsTestUserAllowed('43', env), false);
  assert.equal(telegramStarsTestUserAllowed('-42', env), false);
  assert.equal(telegramStarsTestUserAllowed('42', { ...env, GPOINT_TELEGRAM_STARS_TEST_USER_IDS: '' }), false);
});

test('Stars amount accepts only positive safe integer XTR amounts', () => {
  assert.equal(parseTelegramStarsAmount(1), 1);
  assert.equal(parseTelegramStarsAmount('7'), 7);
  for (const invalid of [0, -1, 1.5, '1.5', '0', 'NaN', Number.MAX_SAFE_INTEGER + 1, null]) {
    assert.throws(() => parseTelegramStarsAmount(invalid));
  }
});

test('pre-checkout accepts only a pending order matching payload, verified payer, XTR and exact amount', () => {
  const valid = { id: 'query-1', invoicePayload: pending.invoicePayload, telegramUserId: '424242', currency: 'XTR', totalAmount: 7 };
  assert.equal(validateTelegramStarsPreCheckout(pending, valid), true);
  assert.equal(validateTelegramStarsPreCheckout({ ...pending, status: 'PAID' }, valid), false);
  assert.equal(validateTelegramStarsPreCheckout(pending, { ...valid, invoicePayload: 'other' }), false);
  assert.equal(validateTelegramStarsPreCheckout(pending, { ...valid, telegramUserId: '424243' }), false);
  assert.equal(validateTelegramStarsPreCheckout(pending, { ...valid, currency: 'USD' }), false);
  assert.equal(validateTelegramStarsPreCheckout(pending, { ...valid, totalAmount: 8 }), false);
});

test('successful_payment validates the same order contract and charge identity', () => {
  const valid = { invoicePayload: pending.invoicePayload, telegramUserId: '424242', currency: 'XTR', totalAmount: 7, telegramPaymentChargeId: 'charge-1' };
  assert.equal(validateTelegramStarsSuccessfulPayment(pending, valid), true);
  assert.equal(validateTelegramStarsSuccessfulPayment(pending, { ...valid, telegramPaymentChargeId: '' }), false);
  assert.equal(validateTelegramStarsSuccessfulPayment(pending, { ...valid, totalAmount: 8 }), false);
  assert.equal(validateTelegramStarsSuccessfulPayment(pending, { ...valid, invoicePayload: 'other' }), false);
  assert.equal(validateTelegramStarsSuccessfulPayment({ ...pending, status: 'PAID', telegramPaymentChargeId: 'charge-1' }, valid), true);
  assert.equal(validateTelegramStarsSuccessfulPayment({ ...pending, status: 'PAID', telegramPaymentChargeId: 'charge-2' }, valid), false);
});

test('official StarTransaction shapes recover incoming Stars and read refunded Stars', () => {
  const paid = { id: 'charge-1', date: 1_765_200_000, amount: 7, source: { type: 'user', transaction_type: 'invoice_payment', invoice_payload: pending.invoicePayload, user: { id: 424242 } } };
  const refunded = { id: 'charge-1', date: 1_765_200_001, amount: 7, receiver: { type: 'user', transaction_type: 'invoice_payment', user: { id: 424242 } } };
  const refundedOrder = { invoicePayload: pending.invoicePayload, payerTelegramUserId: pending.payerTelegramUserId, expectedAmountStars: pending.expectedAmountStars, telegramPaymentChargeId: 'charge-1' };
  assert.equal(classifyTelegramStarTransaction(pending, paid), 'PAID');
  assert.equal(classifyTelegramStarTransaction(refundedOrder, refunded), 'REFUNDED');
  assert.equal(classifyTelegramStarTransaction(pending, { ...paid, source: { ...paid.source, invoice_payload: 'other' } }), null);
  assert.equal(classifyTelegramStarTransaction(pending, { ...paid, source: { ...paid.source, user: { id: 8 } } }), null);
  assert.equal(classifyTelegramStarTransaction({ ...pending, telegramPaymentChargeId: 'charge-1' }, { ...paid, id: 'different-charge' }), null);
  assert.equal(classifyTelegramStarTransaction(pending, { ...paid, amount: 8 }), null);
  assert.equal(classifyTelegramStarTransaction(pending, { ...paid, amount: 1.5 }), null);
  assert.equal(classifyTelegramStarTransaction(pending, { ...paid, nanostar_amount: 1 }), null);
  assert.equal(classifyTelegramStarTransaction(pending, { ...paid, nanostar_amount: 0 }), 'PAID');
  assert.equal(classifyTelegramStarTransaction(pending, { ...paid, receiver: refunded.receiver }), null);
  assert.equal(classifyTelegramStarTransaction(pending, { ...paid, source: undefined }), null);
  assert.equal(classifyTelegramStarTransaction(pending, { ...paid, source: { ...paid.source, transaction_type: 'paid_media_payment' } }), null);
  assert.equal(classifyTelegramStarTransaction(pending, { ...paid, amount: -7 }), null);
});

test('pre-checkout allows the same query ID replay but rejects a different checkout ID', () => {
  const firstReservation = { ...pending, status: 'CHECKOUT_PENDING', telegramPreCheckoutQueryId: 'query-1' };
  const first = { id: 'query-1', invoicePayload: pending.invoicePayload, telegramUserId: '424242', currency: 'XTR', totalAmount: 7 };
  const replay = { ...first };
  const distinct = { ...first, id: 'query-2' };
  assert.equal(validateTelegramStarsPreCheckout(firstReservation, first), true);
  assert.equal(validateTelegramStarsPreCheckout(firstReservation, replay), true);
  assert.equal(validateTelegramStarsPreCheckout(firstReservation, distinct), false);
});

test('invoice request uses exactly one XTR price and the server payload', () => {
  assert.deepEqual(buildTelegramStarsInvoiceRequest('server-generated-payload', 7), {
    title: 'GPoint test purchase',
    description: 'Closed Telegram Stars test transaction',
    payload: 'server-generated-payload',
    provider_token: '',
    currency: 'XTR',
    prices: [{ label: 'Test purchase', amount: 7 }],
  });
  assert.throws(() => buildTelegramStarsInvoiceRequest('', 7));
});

test('pre-checkout reservation is idempotent and only valid paid proofs can recover a cancelled order', () => {
  const valid = { id: 'query-1', invoicePayload: pending.invoicePayload, telegramUserId: '424242', currency: 'XTR', totalAmount: 7, telegramPaymentChargeId: 'charge-1' };
  assert.equal(validateTelegramStarsPreCheckout({ ...pending, status: 'CHECKOUT_PENDING', telegramPreCheckoutQueryId: 'query-1' }, valid), true);
  assert.equal(validateTelegramStarsSuccessfulPayment({ ...pending, status: 'CANCELLED' }, valid), true);
  assert.equal(validateTelegramStarsSuccessfulPayment({ ...pending, status: 'REFUNDED', telegramPaymentChargeId: 'charge-1' }, valid), true);
  assert.equal(validateTelegramStarsSuccessfulPayment({ ...pending, status: 'REFUNDED', telegramPaymentChargeId: 'charge-other' }, valid), false);
  assert.equal(validateTelegramStarsSuccessfulPayment({ ...pending, status: 'CANCELLED' }, { ...valid, totalAmount: 8 }), false);
});

test('Stars activity page size and cursor validation fail closed', () => {
  assert.equal(parseTelegramStarsActivityLimit(), 20);
  assert.equal(parseTelegramStarsActivityLimit('5'), 5);
  for (const value of ['0', '-1', '1.5', '51', '1e2', '']) assert.throws(() => parseTelegramStarsActivityLimit(value));
  assert.equal(parseTelegramStarsActivityCursor(), null);
  assert.throws(() => parseTelegramStarsActivityCursor('not-a-cursor'));
  const impossibleDate = Buffer.from(JSON.stringify({ version: 1, occurredAt: '2026-02-31T00:00:00.000Z', orderId: 'order_1', type: 'purchase' })).toString('base64url');
  assert.throws(() => parseTelegramStarsActivityCursor(impossibleDate));
});

test('Stars activity is owner-scoped, bounded, privacy-minimal and keyset-paginated', async () => {
  const rows = [
    { id: 'order_aaa', userId: 'owner-a', currency: 'XTR', expectedAmountStars: 8, status: 'PAID', paidAt: new Date('2026-12-01T10:00:00.000Z'), refundedAt: null, payerTelegramUserId: 4242n, telegramPaymentChargeId: 'private-charge-a' },
    { id: 'order_bbb', userId: 'owner-a', currency: 'XTR', expectedAmountStars: 4, status: 'REFUNDED', paidAt: new Date('2026-12-02T10:00:00.000Z'), refundedAt: new Date('2026-12-03T10:00:00.000Z'), payerTelegramUserId: 4343n, telegramPaymentChargeId: 'private-charge-b' },
    { id: 'order_ccc', userId: 'owner-a', currency: 'XTR', expectedAmountStars: 7, status: 'REFUND_PENDING', paidAt: new Date('2026-12-04T10:00:00.000Z'), refundedAt: null, payerTelegramUserId: 4444n, telegramPaymentChargeId: 'private-charge-c' },
    { id: 'order_ddd', userId: 'owner-a', currency: 'XTR', expectedAmountStars: 2, status: 'PENDING', paidAt: null, refundedAt: null, payerTelegramUserId: 4545n, telegramPaymentChargeId: null },
    { id: 'order_eee', userId: 'owner-a', currency: 'XTR', expectedAmountStars: 3, status: 'CANCELLED', paidAt: null, refundedAt: null, payerTelegramUserId: 4646n, telegramPaymentChargeId: null },
    { id: 'order_fff', userId: 'owner-b', currency: 'XTR', expectedAmountStars: 99, status: 'PAID', paidAt: new Date('2026-12-05T10:00:00.000Z'), refundedAt: null, payerTelegramUserId: 4747n, telegramPaymentChargeId: 'private-charge-f' },
  ];
  const calls: any[] = [];
  const database = {
    telegramStarsPayment: {
      findMany: async (args: any) => {
        calls.push(args);
        const where = args.where;
        const field = where.status === 'REFUNDED' ? 'refundedAt' : 'paidAt';
        let eligible = rows.filter((row) => row.userId === where.userId && row.currency === where.currency &&
          (Array.isArray(where.status?.in) ? where.status.in.includes(row.status) : row.status === where.status) && row[field] instanceof Date);
        const cursorBranches = where.AND?.[0]?.OR as Array<Record<string, any>> | undefined;
        if (cursorBranches) eligible = eligible.filter((row) => cursorBranches.some((branch) => {
          const dateClause = branch[field];
          if (dateClause?.lt) return row[field]!.getTime() < dateClause.lt.getTime();
          if (dateClause instanceof Date) {
            if (row[field]!.getTime() !== dateClause.getTime()) return false;
            if (branch.id?.lt) return row.id < branch.id.lt;
            return row.id === branch.id;
          }
          return false;
        }));
        eligible.sort((a, b) => b[field]!.getTime() - a[field]!.getTime() || b.id.localeCompare(a.id));
        return eligible.slice(0, args.take).map(({ id, expectedAmountStars, status, paidAt, refundedAt }) => ({ id, expectedAmountStars, status, paidAt, refundedAt }));
      },
    },
  } as any;

  const first = await telegramStarsActivityPage('owner-a', undefined, 2, database);
  assert.equal(first.paymentsEnabled, false);
  assert.equal(first.unit, 'XTR');
  assert.equal(first.items.length, 2);
  assert.deepEqual(first.items.map((item) => [item.type, item.amountStars, item.status]), [
    ['purchase', -7, 'refund_pending'],
    ['refund', 4, 'refunded'],
  ]);
  assert.ok(first.nextCursor);
  assert.equal(JSON.stringify(first).includes('private-charge'), false);
  assert.equal(JSON.stringify(first).includes('4242'), false);
  assert.equal(JSON.stringify(first).includes('order_bbb'), false);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.where.userId, 'owner-a');
    assert.equal(call.where.currency, 'XTR');
    assert.ok(call.take <= 3);
    assert.deepEqual(Object.keys(call.select).sort(), ['expectedAmountStars', 'id', 'paidAt', 'refundedAt', 'status']);
  }

  const second = await telegramStarsActivityPage('owner-a', first.nextCursor!, 2, database);
  assert.deepEqual(second.items.map((item) => [item.type, item.amountStars, item.status]), [
    ['purchase', -4, 'refunded'],
    ['purchase', -8, 'paid'],
  ]);
  assert.equal(second.nextCursor, null);
  assert.equal(new Set([...first.items, ...second.items].map((item) => item.id)).size, 4);
});
