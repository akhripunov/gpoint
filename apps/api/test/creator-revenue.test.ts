import test from 'node:test';
import assert from 'node:assert/strict';
import { distributeRevenue, formatNanoStars } from '../src/creator-revenue.js';
test('20/80 split is equal per unique creator regardless of message count', () => {
  const ids = ['A','A','A','A','A','A','B','B','B','C'];
  const result = distributeRevenue(240000000000n, ids);
  assert.equal(result.platform, 192000000000n);
  assert.deepEqual(result.creators.map(c => c.amount), [16000000000n,16000000000n,16000000000n]);
  assert.deepEqual(result, distributeRevenue(240000000000n, ids.reverse()));
  const tiny = distributeRevenue(13n, ['B','A','B']);
  assert.equal(tiny.platform + tiny.creators.reduce((n,c) => n+c.amount,0n),13n);
  assert.equal(tiny.creators[0]?.creatorId,'A');
  assert.deepEqual(distributeRevenue(11n, ['C','B','A']).creators.map(c => c.amount), [1n,1n,0n]);
  assert.deepEqual(distributeRevenue(240n, []), { platform: 240n, pool: 0n, unallocated: 0n, creators: [] });
  assert.throws(() => distributeRevenue(-1n, []));
  assert.throws(() => distributeRevenue(100n, ['']));
});
test('financial display preserves exact signed nanostars', () => {
  assert.equal(formatNanoStars('-1000000001'),'-1.000000001');
  assert.equal(formatNanoStars('240000000000'),'240');
});
