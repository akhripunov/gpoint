import test from 'node:test';
import assert from 'node:assert/strict';
import { POINTS_LIMITS, pointsRemaining } from '../src/points-policy.js';
import { PREMIUM_TIER_PLAN, PLUS_PLAN, planPrice } from '../src/premium-plans.js';

test('approved tiers share daily usage across upgrades and downgrades', () => {
  assert.deepEqual(POINTS_LIMITS, { free: 50, plus: 50, premium: 100 });
  assert.equal(pointsRemaining('plus', 20, 2), 28);
  assert.equal(pointsRemaining('premium', 50, 0), 50);
  assert.equal(pointsRemaining('plus', 75, 0), 0);
  assert.equal(pointsRemaining('premium', 75, 0), 25);
});
test('Premium is a distinct 999-Star plan and does not activate Pro', () => {
  assert.notEqual(PREMIUM_TIER_PLAN, PLUS_PLAN);
  assert.equal(planPrice(PREMIUM_TIER_PLAN, { NODE_ENV: 'production' }), 999);
});
