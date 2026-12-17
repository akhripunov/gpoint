import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateUsageMicroUsd, plusContribution, summarizeAiCosts } from '../src/ai-cost-policy.js';
test('provider usage arithmetic rounds up and includes all supplied calls', () => {
  const line = { inputTokens: 1000, outputTokens: 500, inputMicroUsdPerMillion: 1000000, outputMicroUsdPerMillion: 2000000 };
  assert.equal(estimateUsageMicroUsd([line, line]), 4000);
  assert.throws(() => estimateUsageMicroUsd([{ ...line, inputTokens: -1 }]));
  assert.equal(plusContribution(1000000, 100000, 50000).contributionMicroUsd, 1346000);
});

test('cached usage and response cost projections are explicit', () => {
  const line = { inputTokens: 1000, cachedInputTokens: 500, inputMicroUsdPerMillion: 1000000,
    cachedInputMicroUsdPerMillion: 200000, outputTokens: 100, outputMicroUsdPerMillion: 2000000 };
  assert.equal(estimateUsageMicroUsd([line]), 800);
  assert.throws(() => estimateUsageMicroUsd([{ ...line, cachedInputTokens: 1001 }]));
  assert.throws(() => summarizeAiCosts([], [10]));
  assert.deepEqual(summarizeAiCosts([4, 1, 3, 2], [10]), { meanMicroUsd: 2.5, medianMicroUsd: 2.5, p95MicroUsd: 4, projectedMicroUsd: [25] });
});
