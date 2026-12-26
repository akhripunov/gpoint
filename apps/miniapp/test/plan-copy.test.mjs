import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
test('plan copy is localized and avoids redundant subscription details', () => {
  const component = read('../src/premium-referral-ui.tsx');
  const intro = 'All plans include messaging during your access period. Invite friends to earn extra free access.';
  const payment = 'Payment is in Telegram Stars. The cost of Stars may vary by country and platform.';
  for (const language of ['en', 'ru']) {
    const messages = JSON.parse(read('../src/i18n/' + language + '.json'));
    for (const key of [intro, payment]) {
      assert.ok(component.includes(key));
      assert.ok(messages[key]);
    }
  }
  assert.doesNotMatch(component, /All plans include AI conversations|tr\("Auto-renewal:"\)|tr\("Paid access until"\)/);
  assert.match(component, /Cancel renewal/);
  assert.match(component, /Purchase and refund terms/);
  assert.match(component, /Payment support/);
});
