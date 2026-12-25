import test from 'node:test';
import assert from 'node:assert/strict';

test('Points policy uses UTC days and configured text cost', async () => {
  const modulePath = '../src/points-policy.js';
  const policy = await import(modulePath).catch(() => null);
  assert.ok(policy, 'Points policy must exist');
  assert.deepEqual(policy.POINTS_LIMITS, { free: 50, plus: 50, premium: 100 });
  assert.equal(policy.POINTS_COSTS.text, 1);
  assert.deepEqual(policy.pointsWindow(new Date('2026-12-25T23:59:59.999Z')), {
    dayKey: '2026-12-25', resetsAt: '2026-12-26T00:00:00.000Z',
  });
});

test('upgrading preserves usage and reserved points; downgrading cannot create points', async () => {
  const modulePath = '../src/points-policy.js';
  const policy = await import(modulePath).catch(() => null);
  assert.ok(policy, 'Points policy must exist');
  assert.equal(policy.pointsRemaining('plus', 45, 3), 2);
  assert.equal(policy.pointsRemaining('free', 70, 2), 0);
  assert.equal(policy.pointsRemaining('free', 0, 0), 50);
});

test('spend daily points first, then unexpired credits in expiry order', async () => {
  const modulePath = '../src/points-policy.js';
  const policy = await import(modulePath);
  const credits = [
    { id: 'later', remaining: 5, expiresAt: null },
    { id: 'expired', remaining: 90, expiresAt: new Date('2026-12-24T00:00:00Z') },
    { id: 'soon', remaining: 3, expiresAt: new Date('2026-12-26T00:00:00Z') },
  ];
  assert.deepEqual(policy.allocatePoints(2, 4, credits, new Date('2026-12-25T00:00:00Z')),
    { daily: 2, credits: [{ id: 'soon', amount: 2 }], missing: 0 });
});

test('public enforcement requires the approved Points policy and trial and paid entitlements', async () => {
  const { pointsPolicyApproved } = await import('../src/monetization-environment.js');
  const env = { NODE_ENV: 'production', GPOINT_MONETIZATION_ENV: 'production',
    TELEGRAM_BOT_TOKEN: 'synthetic', TELEGRAM_WEBHOOK_SECRET: 'synthetic',
    GPOINT_MONETIZATION_SCOPE: 'all', GPOINT_MONETIZATION_ALL_APPROVED: 'true',
    GPOINT_MONETIZATION_ENFORCEMENT_APPROVED: 'true', GPOINT_PUBLIC_ACCESS_START_AT: '2020-01-01T00:00:00.000Z',
    GPOINT_POINTS_ENFORCEMENT: 'true', GPOINT_TRIAL_TRACKING: 'true',
    GPOINT_PREMIUM_ENTITLEMENT: 'true', GPOINT_PREMIUM_ENFORCEMENT: 'true' };
  assert.equal(pointsPolicyApproved(env), true);
  assert.equal(pointsPolicyApproved({ ...env, GPOINT_TRIAL_TRACKING: 'false' }), false);
  assert.equal(pointsPolicyApproved({ ...env, GPOINT_PREMIUM_ENFORCEMENT: 'false' }), false);
  assert.equal(pointsPolicyApproved({ ...env, GPOINT_PREMIUM_ENTITLEMENT: 'false' }), false);
});
