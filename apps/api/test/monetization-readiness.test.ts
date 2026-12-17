import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyShadowAccess, observeMonetizationAccess } from '../src/monetization-readiness.js';

const start = new Date('2026-01-01T00:00:00Z');
const at = (seconds: number) => new Date(start.getTime() + seconds * 1000);
const row = { freeSeconds: 100, accountedAt: start, subscriptionEndsAt: null };
test('shadow classification handles paid intervals and expiration without mutation', () => {
  assert.equal(classifyShadowAccess(null, at(0)), 'NO_RECORD');
  assert.equal(classifyShadowAccess(row, at(99)), 'FREE');
  assert.equal(classifyShadowAccess(row, at(100)), 'EXPIRED');
  assert.equal(classifyShadowAccess({ ...row, subscriptionEndsAt: at(200) }, at(150)), 'PAID');
  assert.equal(classifyShadowAccess({ ...row, subscriptionEndsAt: at(200) }, at(250)), 'FREE');
  assert.equal(classifyShadowAccess({ ...row, subscriptionEndsAt: at(200) }, at(300)), 'EXPIRED');
  assert.equal(row.freeSeconds, 100);
});
test('shadow is opt-in and read failures never affect chat', async () => {
  let reads = 0;
  const db = { userAccessEntitlement: { findUnique: async () => { reads++; throw new Error('unavailable'); } } };
  const events: string[] = [];
  await observeMonetizationAccess(db, 'private-user', {}, start, e => events.push(e));
  assert.equal(reads, 0);
  await observeMonetizationAccess(db, 'private-user', { GPOINT_MONETIZATION_SHADOW: 'true' }, start, e => events.push(e));
  assert.equal(reads, 1);
  assert.deepEqual(events, ['{"event":"MONETIZATION_SHADOW_READ_FAILED"}']);
});
