// Scenario planning in USD, independent of production billing and provider usage.
export type PlusScenario = {
  rewardUsd: number; creatorFraction: number; paidAiUsd: number; variableInfraUsd: number;
  refundUsd: number; taxAndFeesUsd: number; freeAndReferralUsdPerPaid: number; fixedUsd: number;
};
export function plusScenario(s: PlusScenario, subscribers: number) {
  if (!Number.isSafeInteger(subscribers) || subscribers < 0 || Object.values(s).some(n => !Number.isFinite(n) || n < 0) || s.creatorFraction > 1)
    throw new Error('INVALID_SCENARIO');
  const unit = s.rewardUsd * (1-s.creatorFraction) - s.paidAiUsd - s.variableInfraUsd - s.refundUsd - s.taxAndFeesUsd - s.freeAndReferralUsdPerPaid;
  return { unitContributionUsd: unit, profitUsd: subscribers * unit - s.fixedUsd,
    breakEvenSubscribers: unit > 0 ? Math.ceil(s.fixedUsd / unit) : null,
    subscribersFor1000: unit > 0 ? Math.ceil((s.fixedUsd + 1000) / unit) : null };
}
