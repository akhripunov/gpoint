import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { verifyTelegramWebLogin } from '../src/telegram-web-login.js';
import { safeJson, escapeHtml, webPrivacyPolicyUrl } from '../src/web-showcase.js';

test('web privacy policy links require HTTPS without credentials',()=>{
  assert.equal(webPrivacyPolicyUrl({GPOINT_PRIVACY_URL:'https://gpoint.one/policy'}),'https://gpoint.one/policy');
  for(const url of ['', 'http://example.com', 'javascript:alert(1)', 'https://user:pass@example.com'])
    assert.equal(webPrivacyPolicyUrl({GPOINT_PRIVACY_URL:url}),null);
});

test('Telegram widget signature, freshness and field validation',()=>{
  const token='fixture-token', now=1700000000;
  const fields={id:123,first_name:'Test',auth_date:now};
  const check=Object.entries(fields).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+'='+v).join('\n');
  const hash=createHmac('sha256',createHash('sha256').update(token).digest()).update(check).digest('hex');
  assert.equal(verifyTelegramWebLogin({...fields,hash},token,now).id,'123');
  assert.throws(()=>verifyTelegramWebLogin({...fields,hash},token,now+301));
  assert.throws(()=>verifyTelegramWebLogin({...fields,hash,id:456},token,now));
  assert.throws(()=>verifyTelegramWebLogin({...fields,hash,admin:true},token,now));
});
test('SSR serialization escapes HTML while preserving JSON',()=>{
  const input={text:'</script><script>alert(1)</script>'};
  assert.ok(!safeJson(input).includes('<'));assert.deepEqual(JSON.parse(safeJson(input)),input);
  assert.equal(escapeHtml('<&"'),'&lt;&amp;&quot;');
});
