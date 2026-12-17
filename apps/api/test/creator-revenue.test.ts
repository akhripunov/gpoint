import test from 'node:test';
import assert from 'node:assert/strict';
import { distributeRevenue, formatNanoStars } from '../src/creator-revenue.js';
test('20/80 split is exact in nanostars, stable and conserved', () => {
  const weights = [{ creatorId: 'A', count: 6 }, { creatorId: 'B', count: 3 }, { creatorId: 'C', count: 1 }];
  const result = distributeRevenue(240000000000n, weights);
  assert.equal(result.platform, 192000000000n);
  assert.deepEqual(result.creators.map(c => c.amount), [28800000000n,14400000000n,4800000000n]);
  assert.deepEqual(result, distributeRevenue(240000000000n, weights.reverse()));
  const tiny = distributeRevenue(13n, [{ creatorId: 'B', count: 1 }, { creatorId: 'A', count: 1 }]);
  assert.equal(tiny.platform + tiny.creators.reduce((n,c) => n+c.amount,0n),13n);
  assert.equal(tiny.creators[0]?.creatorId,'A');
  assert.equal(distributeRevenue(240n, []).unallocated,48n);
  assert.throws(() => distributeRevenue(-1n, []));
  assert.throws(() => distributeRevenue(100n, [weights[0]!,weights[0]!]));
});
test('financial display preserves exact signed nanostars', () => {
  assert.equal(formatNanoStars('-1000000001'),'-1.000000001');
  assert.equal(formatNanoStars('240000000000'),'240');
});
