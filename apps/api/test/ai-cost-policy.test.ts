import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateUsageMicroUsd, plusContribution } from '../src/ai-cost-policy.js';
test('provider usage arithmetic rounds up and includes all supplied calls', () => {
  const line = { inputTokens: 1000, outputTokens: 500, inputMicroUsdPerMillion: 1000000, outputMicroUsdPerMillion: 2000000 };
  assert.equal(estimateUsageMicroUsd([line, line]), 4000);
  assert.throws(() => estimateUsageMicroUsd([{ ...line, inputTokens: -1 }]));
  assert.equal(plusContribution(1000000, 100000, 50000).contributionMicroUsd, 1346000);
});
