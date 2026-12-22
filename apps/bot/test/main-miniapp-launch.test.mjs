import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/main.ts', import.meta.url), 'utf8');

test('/start and menu use the same direct Mini App URL', () => {
  assert.match(source, /const menuLaunchUrl = miniAppLaunchUrl\(publicAppUrl\)/);
  assert.match(source, /new InlineKeyboard\(\)\.webApp\('Open GPoint', menuLaunchUrl\)/);
  assert.match(source, /setChatMenuButton\([\s\S]*?web_app: \{ url: menuLaunchUrl \}/);
  assert.doesNotMatch(source, /\.url\('Open GPoint'/);
  assert.match(source, /payload\.startsWith\('codex_'/);
  assert.match(source, /searchParams\.set\('v', releaseSha!\)/);
  const startHandler = source.match(/bot\.command\('start',[\s\S]*?\n  \}\);/);
  assert.ok(startHandler, 'the bot must keep a /start handler');
  assert.match(startHandler[0], /ctx\.reply\('Welcome to GPoint — More than a beautiful face\.'/);
  assert.doesNotMatch(startHandler[0], /appAge|showAge|18\+/i, '/start must not ask for age in Telegram chat');
  assert.doesNotMatch(source, /gpoint_age_18/, 'the age confirmation belongs in the Mini App');
});
