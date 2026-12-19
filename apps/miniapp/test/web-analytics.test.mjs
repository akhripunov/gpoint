import test from 'node:test';
import assert from 'node:assert/strict';
import { campaignAttribution, startWebAnalytics } from '../src/web-analytics.ts';

test('campaign attribution excludes arbitrary values and identifiers', () => {
  assert.deepEqual(campaignAttribution('?utm_source=Google&utm_medium=organic&email=private'), { campaign_source: 'google', campaign_medium: 'organic' });
  assert.deepEqual(campaignAttribution('?utm_source=user123&utm_medium=private'), {});
});

test('analytics requires consent and deduplicates route views', () => {
  const values = new Map();
  const scripts = [];
  globalThis.window = {};
  globalThis.localStorage = { getItem: k => values.get(k) ?? null, setItem: (k,v) => values.set(k,v) };
  globalThis.document = { createElement: () => ({}), head: { appendChild: s => scripts.push(s) } };
  globalThis.location = { reload: () => {} };
  const analytics = startWebAnalytics('GTM-ABC123', 'model', '?utm_source=bing');
  assert.equal(scripts.length, 0);
  analytics.consent(true);
  analytics.emit('model_view');
  assert.equal(scripts.length, 1);
  assert.equal(window.dataLayer.filter(x => x.event === 'model_view').length, 1);
  assert.equal(window.dataLayer.filter(x => x.event === 'page_view').length, 1);
  analytics.consent(false);
  assert.equal(values.get('gpoint.analytics.consent'), 'denied');
});

test('GA4 only loads with valid ID and consent, sanitizes and sends each click once', () => {
  const values=new Map();
  const scripts=[];
  globalThis.window={};
  globalThis.localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
  globalThis.document={createElement:()=>({}),head:{appendChild:s=>scripts.push(s)}};
  globalThis.location={reload:()=>{}};
  const disabled=startWebAnalytics('invalid','model','?token=secret');
  disabled.consent(true);
  assert.equal(scripts.length,0);
  values.clear();
  const analytics=startWebAnalytics('G-ABC1234567','model','?token=secret&email=private');
  assert.equal(scripts.length,0);
  analytics.consent(true);
  analytics.emit('page_view');
  analytics.emit('telegram_follow_click');
  analytics.emit('telegram_message_click');
  const calls=window.dataLayer.filter(x=>typeof x[0]==='string').map(x=>Array.from(x));
  assert.equal(scripts.length,1);
  assert.match(scripts[0].src,/gtag\/js\?id=G-ABC1234567/);
  assert.equal(calls.filter(x=>x[0]==='event'&&x[1]==='page_view').length,1);
  for(const name of ['telegram_follow_click','telegram_message_click'])
    assert.equal(calls.filter(x=>x[0]==='event'&&x[1]===name).length,1);
  assert.doesNotMatch(JSON.stringify(calls),/secret|private/);
  analytics.consent(false);
});
