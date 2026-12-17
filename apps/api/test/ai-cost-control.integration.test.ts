import test from 'node:test';
import assert from 'node:assert/strict';
import { Redis } from 'ioredis';
import { RESERVE_SCRIPT } from '../src/ai-cost-control.js';
import { randomUUID } from 'node:crypto';

test('distributed reservations enforce global, per-user and concurrency limits atomically', async () => {
  const url = new URL(process.env.GPOINT_TEST_REDIS_URL ?? 'invalid:');
  if (url.protocol !== 'redis:' || !['localhost','127.0.0.1'].includes(url.hostname) || process.env.NODE_ENV !== 'test')
    throw new Error('Disposable loopback Redis required');
  const redis = new Redis(url.toString(), { maxRetriesPerRequest: 1 });
  const prefix = 'gpoint:test:' + randomUUID();
  const user = prefix + ':user', global = prefix + ':global', lease = prefix + ':lease';
  const reserve = (token: string) => redis.eval(RESERVE_SCRIPT, 3, user, global, lease, 10, 3, 30, 1, 30, token);
  try {
    assert.equal(await reserve('a'), 1);
    assert.equal(await reserve('b'), 0);
    await redis.zrem(lease, 'a');
    assert.equal(await reserve('b'), 1);
    await redis.zrem(lease, 'b');
    assert.equal(await reserve('c'), 1);
    await redis.zrem(lease, 'c');
    assert.equal(await reserve('d'), 0);
  } finally {
    const keys = await redis.keys(prefix + '*');
    if (keys.length) await redis.del(...keys);
    await redis.quit();
  }
});

test('settlement is idempotent and renews only live reservations', async () => {
  const { RESERVE_SCRIPT, SETTLE_SCRIPT, RENEW_SCRIPT } = await import('../src/ai-cost-control.js');
  const url = new URL(process.env.GPOINT_TEST_REDIS_URL ?? 'invalid:');
  if (url.protocol !== 'redis:' || !['localhost','127.0.0.1'].includes(url.hostname) || process.env.NODE_ENV !== 'test') throw Error('Disposable loopback Redis required');
  const redis = new Redis(url.toString());
  const prefix = 'gpoint:test:' + randomUUID();
  const keys = [prefix + ':user', prefix + ':global', prefix + ':lease', prefix + ':receipt'];
  try {
    assert.equal(await redis.eval(RESERVE_SCRIPT, 4, ...keys, 10, 10, 100, 2, 100, 'token'), 1);
    assert.equal(await redis.eval(RENEW_SCRIPT, 2, keys[2], keys[3], 'token'), 1);
    assert.equal(await redis.eval(SETTLE_SCRIPT, 4, ...keys, 'token', 4), 1);
    assert.equal(await redis.eval(SETTLE_SCRIPT, 4, ...keys, 'token', 4), 0);
    assert.equal(await redis.eval(RENEW_SCRIPT, 2, keys[2], keys[3], 'token'), 0);
    assert.equal(await redis.get(keys[1] + ':' + Math.floor(Date.now()/86400000)), '4');
  } finally { const found = await redis.keys(prefix + '*'); if (found.length) await redis.del(...found); await redis.quit(); }
});
