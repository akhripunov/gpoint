import test from 'node:test';
import assert from 'node:assert/strict';
import { plusScenario } from '../src/plus-economics.js';
test('scenario includes fixed, free, referral, tax and refund costs', () => {
  const s = { rewardUsd: 3.12, creatorFraction: .2, paidAiUsd: .5, variableInfraUsd: .2, refundUsd: .1,
    taxAndFeesUsd: .1, freeAndReferralUsdPerPaid: .3, fixedUsd: 100 };
  const r = plusScenario(s, 100);
  assert.ok(Math.abs(r.unitContributionUsd - 1.296) < 1e-9);
  assert.ok(Math.abs(r.profitUsd - 29.6) < 1e-9);
  assert.equal(r.breakEvenSubscribers, 78);
  assert.equal(r.subscribersFor1000, 849);
  assert.equal(plusScenario({ ...s, paidAiUsd: 10 }, 100).breakEvenSubscribers, null);
  assert.throws(() => plusScenario(s, -1));
});
