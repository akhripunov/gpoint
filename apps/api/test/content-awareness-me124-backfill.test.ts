import test from 'node:test';
import assert from 'node:assert/strict';
import { BACKFILL_CAP, CALL_RESERVE, me124BudgetAllows, me124CappedFetch, me124Manifest, runMe124Backfill } from '../src/content-awareness-me124-backfill.js';

test('ME-124 scope is stable under ordering and bound to the exact media source', () => {
  const a = { postId: 'p1', mediaAssetId: 'a1', media: { storageKey: 'key1' } };
  const b = { postId: 'p2', mediaAssetId: 'a2', media: { storageKey: 'key2' } };
  assert.equal(me124Manifest([a,b]), me124Manifest([b,a]));
  assert.notEqual(me124Manifest([a,b]), me124Manifest([a,{ ...b, media: { storageKey: 'changed' } }]));
  assert.notEqual(me124Manifest([a,b]), me124Manifest([a]));
});

test('ME-124 reservations enforce both lifetime and shared daily caps', () => {
  assert.equal(BACKFILL_CAP, .30);
  assert.equal(me124BudgetAllows(0, 0, 1, .05), true);
  assert.equal(me124BudgetAllows(BACKFILL_CAP - CALL_RESERVE / 2, 0, 1, .05), false);
  assert.equal(me124BudgetAllows(0, .99, 1, .05), false);
  assert.equal(me124BudgetAllows(0, 0, 1, .01), false);
  assert.equal(me124BudgetAllows(NaN, 0, 1, .05), false);
  assert.equal(me124BudgetAllows(0, -1, 1, .05), false);
  assert.ok((1048576 * .04 + 3000 * .60) / 1e6 < CALL_RESERVE);
});

test('ME-124 limits the existing route without permitting fallback or another provider', async () => {
  let called = 0;
  const fetcher: typeof fetch = async (_url, init) => {
    called++;
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(body.provider.max_price, { prompt: .04, completion: .60, request: 0, image: 0 });
    assert.equal(body.provider.zdr, true);
    assert.equal(body.provider.allow_fallbacks, false);
    return Response.json({});
  };
  const capped = me124CappedFetch(fetcher);
  const body = { model:'deepseek/deepseek-v4.1-flash-1214', max_tokens:3000,
    provider:{only:['fireworks'],zdr:true,allow_fallbacks:false, data_collection:'deny',require_parameters:true} };
  const url = 'https://openrouter.ai/api/v1/chat/completions';
  await capped(url, { body: JSON.stringify(body) });
  await assert.rejects(capped(url, { body: JSON.stringify({ ...body, provider: { ...body.provider, only: ['other'] } }) }));
  await assert.rejects(capped(url, { body: JSON.stringify({ ...body, provider: { ...body.provider, zdr: false } }) }));
  await assert.rejects(capped('https://example.com', { body: JSON.stringify(body) }));
  assert.equal(called, 1);
});

test('ME-124 never accesses a database outside production', async () => {
  const old = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'test';
    await runMe124Backfill(new Proxy({}, { get() { throw Error('unexpected database access'); } }) as never);
  } finally {
    if (old === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = old;
  }
});
