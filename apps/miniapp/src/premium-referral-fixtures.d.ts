export type PremiumPreviewState = "free-trial" | "ending-soon" | "trial-ended" | "bonus-active" | "subscription-active";
export type PremiumReferralPreview = {
  premiumState: PremiumPreviewState | null;
  referralHistory: "populated" | null;
  trialEndedChat: boolean;
  longTimerPreview: boolean;
};
export function readPremiumReferralPreview(search: string, development: boolean): PremiumReferralPreview;
