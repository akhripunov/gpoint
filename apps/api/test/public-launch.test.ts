import test from 'node:test';
import assert from 'node:assert/strict';
import { initializePublicLaunch } from '../src/public-launch.js';
import { paymentPurchaseAllowed, pointsPolicyApproved } from '../src/monetization-environment.js';

const configured = (): NodeJS.ProcessEnv => ({
  NODE_ENV: 'production', GPOINT_MONETIZATION_ENV: 'production',
  TELEGRAM_BOT_TOKEN: 'synthetic', TELEGRAM_WEBHOOK_SECRET: 'synthetic',
  GPOINT_PAYMENT_SUPPORT_URL: 'mailto:test@example.org', GPOINT_PAYMENT_TERMS_URL: 'https://example.org/terms',
  GPOINT_AI_ACCESS_ENFORCEMENT: 'true', GPOINT_CONVERSATIONS_REVENUE_EVENTS: 'true',
  GPOINT_MONETIZATION_SCOPE: 'all', GPOINT_MONETIZATION_ALL_APPROVED: 'true',
  GPOINT_MONETIZATION_PAYMENTS_APPROVED: 'true', GPOINT_MONETIZATION_ENFORCEMENT_APPROVED: 'true',
  GPOINT_PUBLIC_LAUNCH_ACTIVATE: 'true', GPOINT_PREMIUM_PRICE_STARS: '499',
  GPOINT_PREMIUM_PURCHASE: 'true', GPOINT_PREMIUM_ENTITLEMENT: 'true', GPOINT_PREMIUM_ENFORCEMENT: 'true',
  GPOINT_POINTS_ENFORCEMENT: 'true', GPOINT_TRIAL_TRACKING: 'true', GPOINT_GIFTS_PURCHASE: 'true',
  GPOINT_CREATOR_REVENUE_ACCOUNTING: 'true', GPOINT_REFERRAL_AVAILABLE: 'true',
  GPOINT_REFERRAL_ATTRIBUTION: 'true', GPOINT_REFERRAL_REWARDS: 'true',
  GPOINT_CREATOR_REFERRALS_ENABLED: 'true', GPOINT_PAYMENT_PILOT_PRICING: 'false',
  GPOINT_PRO_PURCHASE: 'false', GPOINT_PAYOUT_REQUESTS: 'false',
});

test('staged configuration cannot sell or start trials, even with a stale calendar value', async () => {
  const env = { ...configured(), GPOINT_PUBLIC_LAUNCH_ACTIVATE: 'false',
    GPOINT_PUBLIC_ACCESS_START_AT: '2020-01-01T00:00:00.000Z',
    GPOINT_CREATOR_REVENUE_START_AT: '2020-01-01T00:00:00.000Z' };
  let calls = 0;
  await initializePublicLaunch({ $transaction: async () => { calls++; } } as any, env);
  assert.equal(calls, 0);
  assert.equal(env.GPOINT_PUBLIC_ACCESS_START_AT, '');
  assert.equal(paymentPurchaseAllowed('123', env), false);
  assert.equal(pointsPolicyApproved(env), false);
});

test('activation reuses the database boundary on every restart', async () => {
  const boundary = new Date('2026-01-02T03:04:05.123Z');
  let inserts = 0;
  const db = { $transaction: async (fn: any) => fn({
    $executeRaw: async () => { inserts++; return 0; },
    productEvent: { findUnique: async () => ({ id: 'gpoint:public-launch:v1',
      eventType: 'PUBLIC_MONETIZATION_ACTIVATED', entityType: 'PUBLIC_LAUNCH', createdAt: boundary }) }
  }) };
  const env = configured();
  await initializePublicLaunch(db as any, env);
  assert.equal(env.GPOINT_PUBLIC_ACCESS_START_AT, boundary.toISOString());
  assert.equal(env.GPOINT_CREATOR_REVENUE_START_AT, boundary.toISOString());
  await initializePublicLaunch(db as any, env);
  assert.equal(env.GPOINT_PUBLIC_ACCESS_START_AT, boundary.toISOString());
  assert.equal(inserts, 2);
  assert.equal(paymentPurchaseAllowed('123', env), true);
});

test('unsafe activation and invalid stored records fail closed', async () => {
  for (const change of [{ GPOINT_PAYMENT_PILOT_PRICING: 'true' }, { GPOINT_PAYOUT_REQUESTS: 'true' },
    { GPOINT_MONETIZATION_ALL_APPROVED: 'false' }, { GPOINT_PRO_PURCHASE: 'true' },
    { GPOINT_MONETIZATION_SCOPE: 'pilot' }, { GPOINT_PAYMENT_PILOT_OWNER_ID: '123' },
    { GPOINT_PAYMENT_SUPPORT_URL: '' }]) {
    const env = { ...configured(), ...change };
    await assert.rejects(initializePublicLaunch({ $transaction: async () => { throw Error('unexpected DB access'); } } as any, env), /configuration/);
    assert.equal(paymentPurchaseAllowed('123', env), false);
  }
  const env = configured();
  await assert.rejects(initializePublicLaunch({ $transaction: async (fn: any) => fn({
    $executeRaw: async () => 0, productEvent: { findUnique: async () => ({ eventType: 'OTHER' }) }
  }) } as any, env), /boundary/);
  assert.equal(env.GPOINT_PUBLIC_ACCESS_START_AT, '');
});
