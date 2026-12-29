import test from 'node:test';
import assert from 'node:assert/strict';
import { BACKFILL_CAP, CALL_RESERVE, me124BudgetAllows, me124CappedFetch, me124Manifest, me124BatchKey, me124LedgerSettled, me124VerifiedRelease, me124RecordReview, me124MayRetry, me124RetryKey, runMe124Backfill } from '../src/content-awareness-me124-backfill.js';

test('ME-124 retries only the three pinned settled attempts once', () => {
  const key = '12032f3c60753b2d7739a095dae2431a049f72570a824f3724473e86cab851ac';
  assert.equal(me124MayRetry(key, { state:'SETTLED', actual:0.001 }, false), true);
  assert.equal(me124MayRetry(key, { state:'RESERVED' }, false), false);
  assert.equal(me124MayRetry(key, { state:'SETTLED' }, false), false);
  assert.equal(me124MayRetry(key, { state:'SETTLED', actual:0.001 }, true), false);
  assert.equal(me124MayRetry('a'.repeat(64), { state:'SETTLED', actual:0.001 }, false), false);
  assert.notEqual(me124RetryKey(key), key);
  assert.equal(me124RetryKey(key), me124RetryKey(key));
});

test('ME-124 review preserves the settled budget and binds safe reasons to the attempt', async () => {
  let update: any;
  const tx = { productEvent: {
    findUniqueOrThrow: async () => ({ eventType:'SMART_IMPORT_AI_COST', entityType:'ME-124-content-awareness-v1',
      metadataJson:{ state:'SETTLED', actual:0.01, reserved:0.01 } }),
    update: async (args: unknown) => { update = args; }
  } };
  await me124RecordReview(tx as any, 'event', 'descriptions-incomplete', { 'invalid-keywords':1 });
  assert.deepEqual(update.data.metadataJson, { state:'SETTLED', actual:0.01, reserved:0.01,
    reviewReason:'descriptions-incomplete', descriptionIssues:{ 'invalid-keywords':1 } });
  assert.equal(update.where.id, 'event');
});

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

test('ME-124 requires exact successful Runtime Verify evidence before any processing', async () => {
  const sha = 'a'.repeat(40), manifest = 'b'.repeat(64);
  const deployment = { id: 123, sha, environment:'production', task:'deploy',
    production_environment:true, transient_environment:false, payload:{run_id:'456',attempt:'1'} };
  const success = { state:'success', environment:'production', description:'Kamal success SHA '+sha+' manifest '+manifest,
    log_url:'https://github.com/akhripunov/gpoint/actions/runs/456',
    environment_url:'https://gpoint.one/#gpoint-manifest-sha256='+manifest+'&gpoint-core-source-sha='+sha };
  const mock = (d: object, s: object): typeof fetch => async url =>
    Response.json(String(url).includes('/statuses') ? [s] : [d]);
  assert.equal(await me124VerifiedRelease(sha, mock(deployment, success)), true);
  assert.equal(await me124VerifiedRelease(sha, mock(deployment, { ...success, state:'in_progress' })), false);
  assert.equal(await me124VerifiedRelease(sha, mock(deployment, { ...success, state:'failure' })), false);
  assert.equal(await me124VerifiedRelease(sha, mock(deployment, { ...success, environment_url:success.environment_url.replace(sha,'c'.repeat(40)) })), false);
  assert.equal(await me124VerifiedRelease(sha, mock({ ...deployment, sha:'c'.repeat(40) }, success)), false);
  assert.equal(await me124VerifiedRelease(sha, mock(deployment, { ...success, log_url:'https://example.com' })), false);
  assert.equal(await me124VerifiedRelease(sha, async () => { throw Error('network'); }), false);
  assert.equal(await me124VerifiedRelease('invalid', async () => { throw Error('unexpected'); }), false);
});

test('ME-124 binds retries to source and batch and stops on uncertain costs', () => {
  const key = me124BatchKey('post', 'asset', 'source', 0);
  assert.equal(key, me124BatchKey('post', 'asset', 'source', 0));
  assert.notEqual(key, me124BatchKey('post', 'asset', 'source', 12));
  assert.notEqual(key, me124BatchKey('post', 'asset', 'new-source', 0));
  assert.equal(me124LedgerSettled([{metadataJson:{state:'SETTLED'}}]), true);
  assert.equal(me124LedgerSettled([{metadataJson:{state:'RESERVED'}}]), false);
  assert.equal(me124LedgerSettled([{metadataJson:null}]), false);
});
