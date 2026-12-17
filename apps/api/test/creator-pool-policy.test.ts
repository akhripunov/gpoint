import test from 'node:test';
import assert from 'node:assert/strict';
import { previewCreatorPool } from '../src/creator-pool-policy.js';
test('20 percent per subscriber, stable integer remainder and refund preview', () => {
  const activity = [{ creatorId: 'b', weight: 1 }, { creatorId: 'a', weight: 2 }];
  const result = previewCreatorPool(42, activity);
  assert.equal(result.pool, 8);
  assert.equal(result.allocations.reduce((n, x) => n + x.amount, 0), 8);
  assert.deepEqual(result, previewCreatorPool(42, [...activity].reverse()));
  assert.equal(previewCreatorPool(42, activity, true).pool, 0);
  assert.equal(previewCreatorPool(42, []).unallocated, 8);
  assert.throws(() => previewCreatorPool(42, [activity[0], activity[0]]));
});
