// Inputs must come from measured provider usage, including separate context/auxiliary calls.
export type UsageLine = { inputTokens: number; outputTokens: number; inputMicroUsdPerMillion: number; outputMicroUsdPerMillion: number };
export function estimateUsageMicroUsd(lines: UsageLine[]) {
  let numerator = 0n;
  for (const l of lines) {
    if (Object.values(l).some(v => !Number.isSafeInteger(v) || v < 0)) throw new Error('INVALID_USAGE');
    numerator += BigInt(l.inputTokens) * BigInt(l.inputMicroUsdPerMillion) + BigInt(l.outputTokens) * BigInt(l.outputMicroUsdPerMillion);
  }
  const cost = (numerator + 999999n) / 1000000n;
  if (cost > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('USAGE_OVERFLOW');
  return Number(cost);
}
export function plusContribution(aiMicroUsd: number, infrastructureMicroUsd: number, refundsMicroUsd: number) {
  if ([aiMicroUsd, infrastructureMicroUsd, refundsMicroUsd].some(n => !Number.isSafeInteger(n) || n < 0)) throw new Error('INVALID_COST');
  // 240 Stars × $0.013 reward, less a provisional 20% creator reserve.
  const rewardMicroUsd = 3120000;
  const creatorReserveMicroUsd = 624000;
  return { rewardMicroUsd, creatorReserveMicroUsd, contributionMicroUsd: rewardMicroUsd - creatorReserveMicroUsd - aiMicroUsd - infrastructureMicroUsd - refundsMicroUsd };
}
