import test from 'node:test';
import assert from 'node:assert/strict';
import { premiumCheckoutOpen, premiumFlags, premiumInvoiceRequest, PREMIUM_PERIOD } from '../src/premium-subscription.js';
import { PLUS_PLAN, PREMIUM_TIER_PLAN, PRO_PLAN } from '../src/premium-plans.js';

test('unaccepted unpaid invoices allow selecting either plan', () => {
  const input = { hasActivePeriod: false, renewalNeedsCancellation: false, plan: PLUS_PLAN, price: 499,
    order: { status: 'PENDING', planVersion: PLUS_PLAN, priceStars: 499, firstChargeId: null } };
  assert.equal(premiumCheckoutOpen(input), true);
  assert.equal(premiumCheckoutOpen({ ...input, plan: PREMIUM_TIER_PLAN, price: 999 }), true);
  assert.equal(premiumCheckoutOpen({ ...input, price: 498 }), true);
  assert.equal(premiumCheckoutOpen({ ...input, hasPendingPayment: true }), false);
  assert.equal(premiumCheckoutOpen({ ...input, order: { ...input.order, firstChargeId: 'charge' } }), false);
  assert.equal(premiumCheckoutOpen({ ...input, order: { ...input.order, status: 'CHECKOUT_PENDING' } }), false);
  assert.equal(premiumCheckoutOpen({ ...input, hasActivePeriod: true }), false);
  assert.equal(premiumCheckoutOpen({ ...input, renewalNeedsCancellation: true }), false);
  assert.equal(premiumCheckoutOpen({ ...input, price: null }), false);
  assert.equal(premiumCheckoutOpen({ ...input, order: null }), true);
});

test('Premium flags fail closed in production, on remote DB, and without price', () => {
  const env = { NODE_ENV: 'test', DATABASE_URL: 'postgresql://localhost/gpoint_test',
    GPOINT_TELEGRAM_STARS_TEST_MODE: 'true', GPOINT_PREMIUM_TEST_MODE: 'true',
    GPOINT_PREMIUM_PURCHASE: 'true', GPOINT_PREMIUM_ENTITLEMENT: 'true', GPOINT_PREMIUM_ENFORCEMENT: 'true' };
  assert.equal(premiumFlags(env).purchase, false);
  assert.equal(premiumFlags({ ...env, GPOINT_PREMIUM_PRICE_STARS: '42' }).purchase, true);
  assert.equal(premiumFlags({ ...env, NODE_ENV: 'production', GPOINT_PREMIUM_PRICE_STARS: '42' }).entitlement, false);
  assert.equal(premiumFlags({ ...env, DATABASE_URL: 'postgresql://remote/gpoint', GPOINT_PREMIUM_PRICE_STARS: '42' }).enforcement, false);
  for (const price of ['0','-1','1.5','10001',' 42','1e2']) assert.equal(premiumFlags({ ...env, GPOINT_PREMIUM_PRICE_STARS: price }).purchase, false);
});
test('subscription invoice uses server plan and Telegram monthly period', () => {
  const invoice = premiumInvoiceRequest('premium_test', 42);
  assert.equal(invoice.currency, 'XTR');
  assert.equal(invoice.subscription_period, PREMIUM_PERIOD);
  assert.equal(invoice.prices[0].amount, 42);
  assert.throws(() => premiumInvoiceRequest('premium_test', 0));
  assert.throws(() => premiumInvoiceRequest('premium_test', 10001));
});

test('both plans retain the production monthly period in invoice requests', () => {
  for (const plan of [PLUS_PLAN, PRO_PLAN]) {
    assert.equal(premiumInvoiceRequest('premium_test', 42, plan).subscription_period, 2592000);
  }
});

test('one-time pilot invoice has no Telegram subscription period', () => {
  const invoice = premiumInvoiceRequest('premium_pilot_test', 1, PLUS_PLAN, true);
  assert.equal(invoice.currency, 'XTR');
  assert.equal(invoice.prices[0].amount, 1);
  assert.equal('subscription_period' in invoice, false);
  assert.equal(premiumInvoiceRequest('premium_normal', 240).subscription_period, PREMIUM_PERIOD);
});
