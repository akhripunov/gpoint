import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldRetryFeed, feedRetryDelay } from '../src/feed-retry.js';
test('feed retries only transient failures with bounded delays', () => {
  for (const status of [400,401,403,404,422]) assert.equal(shouldRetryFeed(0,{status}),false);
  for (const status of [408,429,500,502,503]) assert.equal(shouldRetryFeed(0,{status}),true);
  assert.equal(shouldRetryFeed(0,new TypeError('network')),true);
  assert.equal(shouldRetryFeed(2,{status:503}),false);
  assert.deepEqual([0,1,2,10].map(feedRetryDelay),[500,1000,2000,2000]);
});
