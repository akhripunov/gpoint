import test from 'node:test';
import assert from 'node:assert/strict';
import * as plans from '../src/premium-plans.js';
test('Pro has a distinct selectable plan and requires explicit price', () => {
  assert.equal(plans.purchasablePlan(plans.PRO_PLAN), true);
  assert.equal(plans.planPrice(plans.PRO_PLAN, { NODE_ENV: 'production' }), null);
  assert.equal(plans.planPrice(plans.PRO_PLAN, { NODE_ENV: 'production', GPOINT_PRO_PRICE_STARS: '720' }), 720);
  assert.equal(plans.planPrice(plans.PRO_PLAN, { NODE_ENV: 'production', GPOINT_PRO_PRICE_STARS: '721' }), null);
});
import { giftPurchaseEnvironment, giftOrderAuthorized } from '../src/gift-policy.js';
import { telegramIdentityFingerprint } from '../src/monetization-environment.js';
test('gift purchases require approval and bind obligations to the original bot after shutdown', () => {
  const env = { NODE_ENV: 'production', GPOINT_PAYMENT_SUPPORT_URL: 'mailto:test@example.org', GPOINT_PAYMENT_TERMS_URL: 'https://example.org/terms', GPOINT_MONETIZATION_ENV: 'production', TELEGRAM_BOT_TOKEN: 'synthetic', TELEGRAM_WEBHOOK_SECRET: 'synthetic',
    GPOINT_MONETIZATION_SCOPE: 'pilot', GPOINT_MONETIZATION_PILOT_IDS: '42', GPOINT_MONETIZATION_PAYMENTS_APPROVED: 'true', GPOINT_GIFTS_PURCHASE: 'true' };
  assert.equal(giftPurchaseEnvironment('42', env), 'PRODUCTION');
  assert.equal(giftPurchaseEnvironment('43', env), null);
  const stopped = { ...env, GPOINT_GIFTS_PURCHASE: 'false' };
  assert.equal(giftPurchaseEnvironment('42', stopped), null);
  assert.equal(giftOrderAuthorized({ environment: 'PRODUCTION', botIdentity: telegramIdentityFingerprint('synthetic') }, stopped), true);
  assert.equal(giftOrderAuthorized({ environment: 'PRODUCTION', botIdentity: telegramIdentityFingerprint('other') }, stopped), false);
});
