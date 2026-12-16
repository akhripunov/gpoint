import assert from "node:assert/strict";
import test from "node:test";
import { readPremiumReferralPreview } from "../src/premium-referral-fixtures.js";

test("Premium and referral fixture query parameters are ignored outside development", () => {
  assert.deepEqual(readPremiumReferralPreview("?premiumFixture=trial-ended&referralFixture=history-populated&trialEnded=1", false), {
    premiumState: null,
    referralHistory: null,
    trialEndedChat: false,
    longTimerPreview: false,
  });
});

test("development preview accepts only the documented Premium states", () => {
  for (const premiumState of ["free-trial", "ending-soon", "trial-ended", "bonus-active", "subscription-active"]) {
    assert.equal(readPremiumReferralPreview(`?premiumFixture=${premiumState}`, true).premiumState, premiumState);
  }
  assert.equal(readPremiumReferralPreview("?premiumFixture=paid-and-block-chat", true).premiumState, null);
});

test("development fixtures expose referral history and chat preview without enabling access control", () => {
  const preview = readPremiumReferralPreview("?referralFixture=history-populated&trialEnded=1", true);
  assert.equal(preview.referralHistory, "populated");
  assert.equal(preview.trialEndedChat, true);
  assert.deepEqual(readPremiumReferralPreview("?trialEnded=2", true), {
    premiumState: null,
    referralHistory: null,
    trialEndedChat: false,
    longTimerPreview: false,
  });
});

test("the 30-day timer is available only as an explicit bonus display fixture", () => {
  assert.equal(readPremiumReferralPreview("?premiumFixture=bonus-active&premiumTimerFixture=30-days", true).longTimerPreview, true);
  assert.equal(readPremiumReferralPreview("?premiumFixture=free-trial&premiumTimerFixture=30-days", true).longTimerPreview, false);
  assert.equal(readPremiumReferralPreview("?premiumFixture=bonus-active&premiumTimerFixture=30-days", false).longTimerPreview, false);
});
