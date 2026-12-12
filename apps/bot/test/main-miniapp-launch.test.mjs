import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/main.ts', import.meta.url), 'utf8');

test('menu button and /start both open the configured Telegram Main Mini App', () => {
  assert.match(source, /const mainMiniAppUrl = 'https:\/\/t\.me\/gpointappbot\?startapp';/);
  assert.match(source, /const launchUrl = miniAppLaunchUrl\(mainMiniAppUrl\)/);
  assert.match(source, /new InlineKeyboard\(\)\.webApp\('Open GPoint', launchUrl\)/);
  assert.match(source, /setChatMenuButton\([\s\S]*?web_app: \{ url: launchUrl \}/);
  assert.match(source, /searchParams\.set\('v', releaseSha!\)/);
});
