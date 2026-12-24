import test from 'node:test';
import assert from 'node:assert/strict';
import * as plans from '../src/premium-plans.js';
import * as payouts from '../src/creator-payouts.js';

test('Pro is a separately priced selectable plan with no implicit production price', () => {
  assert.equal(plans.purchasablePlan(plans.PRO_PLAN), true);
  assert.equal(plans.planPrice(plans.PRO_PLAN, { NODE_ENV: 'production' }), null);
  assert.equal(plans.planPrice(plans.PRO_PLAN, { NODE_ENV: 'production', GPOINT_PRO_PRICE_STARS: '720' }), 720);
  assert.equal(plans.planPrice(plans.PRO_PLAN, { NODE_ENV: 'production', GPOINT_PRO_PRICE_STARS: '721' }), null);
});
test('payout availability subtracts reservations and preserves refund debt', () => {
  assert.deepEqual(payouts.payoutAvailability(100n, 60n), { available: 40n, debt: 0n });
  assert.deepEqual(payouts.payoutAvailability(-10n, 60n), { available: 0n, debt: 70n });
  assert.throws(() => payouts.payoutAvailability(100n, -1n));
});

import { assertIsolatedMonetizationTest } from '../src/monetization-test-guard.js';
test('isolated test server rejects production credentials and non-local databases', () => {
  const env = { NODE_ENV: 'test', GPOINT_TELEGRAM_STARS_TEST_MODE: 'true', GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN: 'synthetic', TELEGRAM_WEBHOOK_SECRET: 'synthetic', DATABASE_URL: 'postgresql://localhost/gpoint_test', GPOINT_TELEGRAM_STARS_TEST_USER_IDS: '123' };
  assert.doesNotThrow(() => assertIsolatedMonetizationTest(env));
  for (const extra of [{ TELEGRAM_BOT_TOKEN: 'synthetic' }, { DATABASE_URL: 'postgresql://remote/gpoint_test' }, { DATABASE_URL: 'postgresql://localhost/gpoint' }, { REDIS_URL: 'redis://localhost' }, { EROS_API_URL: 'https://example.org' }])
    assert.throws(() => assertIsolatedMonetizationTest({ ...env, ...extra }));
});
