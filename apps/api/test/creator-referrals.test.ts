import test from 'node:test';
import assert from 'node:assert/strict';
import { creatorReferralCode, creatorReferralEnvironment, referralCommission, referralWindowEnd } from '../src/creator-referrals.js';

test('creator referral codes and funding are bounded', () => {
  const code = 'a'.repeat(22);
  assert.equal(creatorReferralCode('mref_' + code), code);
  for (const invalid of ['ref_' + code, 'mref_short', 'mref_' + code + '!']) assert.equal(creatorReferralCode(invalid), null);
  assert.equal(referralCommission(80_000_000_000n), 4_000_000_000n);
  assert.equal(referralCommission(39n), 1n);
  assert.equal(referralCommission(-1n), 0n);
});
test('referral window ends after twelve UTC calendar months, excluding the end instant', () => {
  assert.equal(referralWindowEnd(new Date('2024-02-29T12:30:01.123Z')).toISOString(), '2025-02-28T12:30:01.123Z');
  assert.equal(referralWindowEnd(new Date('2026-12-24T12:00:00Z')).toISOString(), '2027-12-24T12:00:00.000Z');
});
test('creator referral rollout fails closed outside explicit environments', () => {
  assert.equal(creatorReferralEnvironment({ NODE_ENV: 'production', GPOINT_CREATOR_REFERRALS_ENABLED: 'true' }), null);
  assert.equal(creatorReferralEnvironment({ NODE_ENV: 'test', GPOINT_CREATOR_REFERRALS_ENABLED: 'true',
    GPOINT_CREATOR_REFERRAL_TEST_MODE: 'true', DATABASE_URL: 'postgresql://localhost/production' }), null);
  assert.equal(creatorReferralEnvironment({ NODE_ENV: 'test', GPOINT_CREATOR_REFERRALS_ENABLED: 'true',
    GPOINT_CREATOR_REFERRAL_TEST_MODE: 'true', DATABASE_URL: 'postgresql://127.0.0.1/referral_test' }), 'TEST');
});
