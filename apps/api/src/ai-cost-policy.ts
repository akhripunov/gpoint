// Inputs must come from measured provider usage, including separate context/auxiliary calls.
export type UsageLine = { inputTokens: number; outputTokens: number; inputMicroUsdPerMillion: number; outputMicroUsdPerMillion: number;
  cachedInputTokens?: number; cachedInputMicroUsdPerMillion?: number };
export function estimateUsageMicroUsd(lines: UsageLine[]) {
  let numerator = 0n;
  for (const l of lines) {
    const cached = l.cachedInputTokens ?? 0;
    if ([l.inputTokens, l.outputTokens, l.inputMicroUsdPerMillion, l.outputMicroUsdPerMillion, cached,
      l.cachedInputMicroUsdPerMillion ?? 0].some(v => !Number.isSafeInteger(v) || v < 0) ||
      cached > l.inputTokens || (cached > 0 && l.cachedInputMicroUsdPerMillion === undefined)) throw new Error('INVALID_USAGE');
    numerator += BigInt(l.inputTokens - cached) * BigInt(l.inputMicroUsdPerMillion) +
      BigInt(cached) * BigInt(l.cachedInputMicroUsdPerMillion ?? 0) + BigInt(l.outputTokens) * BigInt(l.outputMicroUsdPerMillion);
  }
  const cost = (numerator + 999999n) / 1000000n;
  if (cost > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('USAGE_OVERFLOW');
  return Number(cost);
}
// Caller supplies per-response totals including auxiliary calls and retries.
// Projections are estimates using explicit response counts, never provider receipts.
export function summarizeAiCosts(costs: number[], projectedResponseCounts: number[]) {
  if (!costs.length || [...costs, ...projectedResponseCounts].some(n => !Number.isSafeInteger(n) || n < 0)) throw new Error('INVALID_COST_SAMPLE');
  const sorted = [...costs].sort((a,b) => a-b);
  const mean = sorted.reduce((a,b) => a+b, 0) / sorted.length;
  if (!Number.isSafeInteger(sorted.reduce((a,b) => a+b, 0))) throw new Error('USAGE_OVERFLOW');
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle]! : (sorted[middle-1]! + sorted[middle]!) / 2;
  return { meanMicroUsd: mean, medianMicroUsd: median, p95MicroUsd: sorted[Math.ceil(sorted.length * .95)-1]!,
    projectedMicroUsd: projectedResponseCounts.map(count => mean * count) };
}
export function plusContribution(aiMicroUsd: number, infrastructureMicroUsd: number, refundsMicroUsd: number) {
  if ([aiMicroUsd, infrastructureMicroUsd, refundsMicroUsd].some(n => !Number.isSafeInteger(n) || n < 0)) throw new Error('INVALID_COST');
  // 240 Stars × $0.013 reward, less a provisional 20% creator reserve.
  const rewardMicroUsd = 3120000;
  const creatorReserveMicroUsd = 624000;
  return { rewardMicroUsd, creatorReserveMicroUsd, contributionMicroUsd: rewardMicroUsd - creatorReserveMicroUsd - aiMicroUsd - infrastructureMicroUsd - refundsMicroUsd };
}
