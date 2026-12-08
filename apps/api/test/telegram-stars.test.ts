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
} from '../src/telegram-stars.js';

const pending = {
  invoicePayload: 'server-generated-payload',
  payerTelegramUserId: 424242n,
  expectedAmountStars: 7,
  currency: 'XTR',
  status: 'PENDING',
  telegramPaymentChargeId: null,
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
  const valid = { invoicePayload: pending.invoicePayload, telegramUserId: '424242', currency: 'XTR', totalAmount: 7 };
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

test('Telegram transaction read-back distinguishes exact invoice payment and refund', () => {
  const paid = { id: 'charge-1', amount: 7, currency: 'XTR', source: { type: 'user', transaction_type: 'invoice_payment', invoice_payload: pending.invoicePayload, user: { id: 424242 } } };
  const refunded = { id: 'charge-1', amount: -7, receiver: { type: 'user', user: { id: 424242 } } };
  assert.equal(classifyTelegramStarTransaction(pending, paid), 'PAID');
  assert.equal(classifyTelegramStarTransaction({ invoicePayload: pending.invoicePayload, payerTelegramUserId: pending.payerTelegramUserId, expectedAmountStars: pending.expectedAmountStars, telegramPaymentChargeId: 'charge-1' }, { ...refunded, currency: 'XTR' }), 'REFUNDED');
  assert.equal(classifyTelegramStarTransaction({ invoicePayload: pending.invoicePayload, payerTelegramUserId: pending.payerTelegramUserId, expectedAmountStars: pending.expectedAmountStars, telegramPaymentChargeId: 'charge-1' }, refunded), null);
  assert.equal(classifyTelegramStarTransaction(pending, { ...paid, source: { ...paid.source, invoice_payload: 'other' } }), null);
  assert.equal(classifyTelegramStarTransaction(pending, { ...paid, source: { ...paid.source, user: { id: 8 } } }), null);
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
  const valid = { invoicePayload: pending.invoicePayload, telegramUserId: '424242', currency: 'XTR', totalAmount: 7, telegramPaymentChargeId: 'charge-1' };
  assert.equal(validateTelegramStarsPreCheckout({ ...pending, status: 'CHECKOUT_PENDING' }, valid), true);
  assert.equal(validateTelegramStarsSuccessfulPayment({ ...pending, status: 'CANCELLED' }, valid), true);
  assert.equal(validateTelegramStarsSuccessfulPayment({ ...pending, status: 'REFUNDED', telegramPaymentChargeId: 'charge-1' }, valid), true);
  assert.equal(validateTelegramStarsSuccessfulPayment({ ...pending, status: 'REFUNDED', telegramPaymentChargeId: 'charge-other' }, valid), false);
  assert.equal(validateTelegramStarsSuccessfulPayment({ ...pending, status: 'CANCELLED' }, { ...valid, totalAmount: 8 }), false);
});
