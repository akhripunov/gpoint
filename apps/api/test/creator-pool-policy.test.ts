import test from 'node:test';
import assert from 'node:assert/strict';
import { previewCreatorPool } from '../src/creator-pool-policy.js';
test('20 percent per subscriber, equal unique shares and refund preview', () => {
  const activity = ['b', 'a', 'a'];
  const result = previewCreatorPool(42, activity);
  assert.equal(result.pool, 8);
  assert.deepEqual(result.allocations, [{ creatorId: 'a', amount: 4 }, { creatorId: 'b', amount: 4 }]);
  assert.equal(result.allocations.reduce((n, x) => n + x.amount, 0), 8);
  assert.deepEqual(result, previewCreatorPool(42, [...activity].reverse()));
  assert.equal(previewCreatorPool(42, activity, true).pool, 0);
  assert.equal(previewCreatorPool(42, []).unallocated, 0);
  assert.equal(previewCreatorPool(42, []).pool, 0);
  assert.throws(() => previewCreatorPool(42, ['']));
});
