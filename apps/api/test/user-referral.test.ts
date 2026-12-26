import test from 'node:test';
import assert from 'node:assert/strict';
import { canQualify, DAY_SECONDS, MAX_FREE_SECONDS, REWARD_SECONDS, TRIAL_SECONDS, referralCodeFromStart, referralFlags, settleAccess, utcMonthStart } from '../src/user-referral-policy.js';

const at = (hours: number) => new Date(Date.UTC(2026, 11, 1) + hours * 3600000);
const initial = { freeSeconds: TRIAL_SECONDS, referralSeconds: 0, accountedAt: at(0), subscriptionEndsAt: null, intervalSeconds: TRIAL_SECONDS };
test('retry only transient serialization and deadlock failures from raw referral queries', async () => {
  const { retryableReferralTransaction } = await import('../src/user-referral.js');
  for (const error of [{ code: 'P2034' }, { code: 'P2002' }, { code: 'P2010', meta: { code: '40001' } }, { code: 'P2010', meta: { code: '40P01' } }])
    assert.equal(retryableReferralTransaction(error), true);
  for (const error of [null, {}, { code: 'P2010' }, { code: 'P2010', meta: { code: '42601' } }])
    assert.equal(retryableReferralTransaction(error), false);
});
test('contract durations and UTC month boundaries', () => {
  assert.equal(TRIAL_SECONDS, 72 * 3600); assert.equal(REWARD_SECONDS, 72 * 3600);
  assert.equal(MAX_FREE_SECONDS, 720 * 3600);
  assert.equal(utcMonthStart(new Date('2027-01-01T00:00:00Z')).toISOString(), '2027-01-01T00:00:00.000Z');
  assert.equal(utcMonthStart(new Date('2026-12-31T23:59:59Z')).toISOString(), '2026-12-01T00:00:00.000Z');
});
test('calendar time expires, paid period preserves free time', () => {
  assert.equal(settleAccess(initial, at(10)).freeSeconds, 62 * 3600);
  assert.equal(settleAccess(initial, at(100)).freeSeconds, 0);
  const paid = { ...initial, subscriptionEndsAt: at(48) };
  assert.equal(settleAccess(paid, at(24)).freeSeconds, TRIAL_SECONDS);
  assert.equal(settleAccess(paid, at(50)).freeSeconds, 70 * 3600);
  assert.equal(settleAccess(paid, at(24)).expiresAt?.getTime(), at(120).getTime());
  assert.equal(settleAccess(paid, at(24)).subscriptionExpiresAt?.getTime(), at(48).getTime());
  assert.equal(settleAccess({ ...paid, freeSeconds: 0 }, at(24)).subscriptionExpiresAt?.getTime(), at(48).getTime());
  assert.equal(settleAccess(paid, at(48)).subscriptionExpiresAt, null);
});
test('six distinct confirmed exchanges and a return after 24 hours are required', () => {
  const events = (hours: number[]) => hours.map(h => ({ completedAt: at(h) }));
  assert.equal(canQualify(events([0,1,2,3,24])), false);
  assert.equal(canQualify(events([0,1,2,3,4,23.99])), false);
  assert.equal(canQualify(events([0,1,2,3,4,24])), true);
  assert.equal(canQualify(events([0,1,2,3,24,25])), true);
});
test('only signed-start namespace shape is accepted and production flags fail closed', () => {
  assert.equal(referralCodeFromStart('model_abc'), null);
  assert.equal(referralCodeFromStart('ref_' + 'a'.repeat(22)), 'a'.repeat(22));
  assert.equal(referralCodeFromStart('ref_123'), null);
  const env = { NODE_ENV: 'production', GPOINT_REFERRAL_TEST_MODE: 'true', GPOINT_AI_ACCESS_ENFORCEMENT: 'true', DATABASE_URL: 'postgresql://localhost/test' };
  assert.equal(referralFlags(env).enforcement, false);
  assert.equal(referralFlags({ ...env, NODE_ENV: 'test', DATABASE_URL: 'postgresql://remote.example/test' }).enforcement, false);
  assert.equal(referralFlags({ ...env, NODE_ENV: 'test' }).enforcement, true);
});

test('disabled referral tracking never accesses referral storage, including cleanup', async () => {
  const { beginReferralTracking, finishReferralTracking, assertChatAccess } = await import('../src/user-referral.js');
  const previous = process.env.GPOINT_REFERRAL_TEST_MODE;
  process.env.GPOINT_REFERRAL_TEST_MODE = 'false';
  let accesses = 0;
  const db = new Proxy({}, { get() { accesses++; throw new Error('unexpected database access'); } }) as any;
  try {
    assert.equal(await assertChatAccess(db, 'user'), true);
    assert.equal(await beginReferralTracking(db, 'user', 'eros', 'session', 'message'), false);
    await finishReferralTracking(db, false, 'user', 'message', 'response');
    await finishReferralTracking(db, true, 'user', 'message', 'response');
    assert.equal(accesses, 0);
  } finally {
    if (previous === undefined) delete process.env.GPOINT_REFERRAL_TEST_MODE;
    else process.env.GPOINT_REFERRAL_TEST_MODE = previous;
  }
});

test('referral storage failures do not reject chat tracking hooks', async () => {
  const { beginReferralTracking, finishReferralTracking } = await import('../src/user-referral.js');
  const keys = ['NODE_ENV', 'DATABASE_URL', 'GPOINT_REFERRAL_TEST_MODE', 'GPOINT_REFERRAL_ATTRIBUTION', 'GPOINT_REFERRAL_REWARDS'];
  const previous = keys.map(key => process.env[key]);
  Object.assign(process.env, { NODE_ENV: 'test', DATABASE_URL: 'postgresql://localhost/referral_test',
    GPOINT_REFERRAL_TEST_MODE: 'true', GPOINT_REFERRAL_ATTRIBUTION: 'true', GPOINT_REFERRAL_REWARDS: 'true' });
  const db = new Proxy({}, { get() { throw new Error('storage unavailable'); } }) as any;
  try {
    assert.equal(await beginReferralTracking(db, 'user', 'eros', 'session', 'message'), false);
    await assert.doesNotReject(() => finishReferralTracking(db, true, 'user', 'message', 'response'));
  } finally {
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index];
    });
  }
});

test('active paid access reports the paid end even when free or referral time is retained', async () => {
  const keys = ['NODE_ENV', 'GPOINT_REFERRAL_TEST_MODE', 'DATABASE_URL', 'GPOINT_TRIAL_TRACKING', 'GPOINT_REFERRAL_REWARDS'];
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  Object.assign(process.env, { NODE_ENV: 'test', GPOINT_REFERRAL_TEST_MODE: 'true',
    DATABASE_URL: 'postgresql://localhost/points_test', GPOINT_TRIAL_TRACKING: 'true', GPOINT_REFERRAL_REWARDS: 'false' });
  try {
    const { accessState } = await import('../src/user-referral.js');
    for (const freeSeconds of [0, TRIAL_SECONDS]) {
      const row = { ...initial, freeSeconds, subscriptionEndsAt: at(48) };
      const tx = { userAccessEntitlement: { findUnique: async () => row, update: async () => row } };
      const db = { $transaction: async (fn: (tx: unknown) => unknown) => fn(tx) };
      const state = await accessState(db as any, 'test-user', at(24));
      assert.equal(state.status, 'SUBSCRIPTION_ACTIVE');
      assert.equal('expiresAt' in state ? state.expiresAt : null, at(48).toISOString());
    }
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});
