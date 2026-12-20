import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/main.ts', import.meta.url), 'utf8');

test('/start opens Main Mini App; menu uses the configured direct HTTPS URL', () => {
  assert.match(source, /const mainMiniAppUrl = 'https:\/\/t\.me\/gpointappbot\?startapp';/);
  assert.match(source, /const launchUrl = miniAppLaunchUrl\(mainMiniAppUrl\)/);
  assert.match(source, /new InlineKeyboard\(\)\.url\('Open GPoint', launchUrl\)/);
  assert.match(source, /new InlineKeyboard\(\)\.webApp\('Open GPoint', miniAppLaunchUrl\(publicAppUrl\)\)/);
  assert.match(source, /const menuLaunchUrl = miniAppLaunchUrl\(publicAppUrl\)/);
  assert.match(source, /setChatMenuButton\([\s\S]*?web_app: \{ url: menuLaunchUrl \}/);
  assert.match(source, /searchParams\.set\('v', releaseSha!\)/);
  const startHandler = source.match(/bot\.command\('start',[\s\S]*?\n  \}\);/);
  assert.ok(startHandler, 'the bot must keep a /start handler');
  assert.match(startHandler[0], /ctx\.reply\('Welcome to GPoint — a creator-first feed\.'/);
  assert.doesNotMatch(startHandler[0], /appAge|showAge|18\+/i, '/start must not ask for age in Telegram chat');
  assert.doesNotMatch(source, /gpoint_age_18/, 'the age confirmation belongs in the Mini App');
});
