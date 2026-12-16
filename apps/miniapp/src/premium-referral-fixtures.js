const premiumStates = new Set([
  "free-trial",
  "ending-soon",
  "trial-ended",
  "bonus-active",
  "subscription-active",
]);

/**
 * URL-driven previews are deliberately inert outside Vite development mode.
 * They never read or write account state, storage, or chat access.
 */
export function readPremiumReferralPreview(search, development) {
  if (!development) {
    return { premiumState: null, referralHistory: null, trialEndedChat: false, longTimerPreview: false };
  }

  const params = new URLSearchParams(search);
  const requestedPremiumState = params.get("premiumFixture");
  return {
    premiumState: premiumStates.has(requestedPremiumState) ? requestedPremiumState : null,
    referralHistory: params.get("referralFixture") === "history-populated" ? "populated" : null,
    trialEndedChat: params.get("trialEnded") === "1",
    longTimerPreview: requestedPremiumState === "bonus-active" && params.get("premiumTimerFixture") === "30-days",
  };
}
