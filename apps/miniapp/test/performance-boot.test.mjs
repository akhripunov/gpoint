import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { waitForTelegramInitData } from '../src/telegram-bootstrap.js';

test('available signed data is returned without waiting', async () => {
  let sleeps = 0;
  assert.equal(await waitForTelegramInitData(() => 'signed', () => false, async () => { sleeps++; }), 'signed');
  assert.equal(sleeps, 0);
});

test('a late Telegram bridge can provide signed data', async () => {
  let sleeps = 0;
  const result = await waitForTelegramInitData(() => sleeps === 3 ? 'signed' : null, () => true, async () => { sleeps++; });
  assert.equal(result, 'signed');
  assert.equal(sleeps, 3);
});

test('ordinary browsers fail closed after a short grace period', async () => {
  let sleeps = 0;
  assert.equal(await waitForTelegramInitData(() => null, () => false, async () => { sleeps++; }), null);
  assert.ok(sleeps > 0 && sleeps <= 3);
});

test('a Telegram bridge without data still fails closed at the bounded timeout', async () => {
  let sleeps = 0;
  assert.equal(await waitForTelegramInitData(() => null, () => true, async () => { sleeps++; }), null);
  assert.equal(sleeps, 100);
});

test('static delivery compresses assets and separates immutable and revalidated resources', async () => {
  const config = await readFile(new URL('../../../infra/production/nginx-miniapp.conf', import.meta.url), 'utf8');
  assert.match(config, /gzip\s+on;/);
  assert.match(config, /gzip_vary\s+on;/);
  assert.match(config, /immutable/);
  assert.match(config, /no-store/);
  assert.match(config, /no-cache/);
});

test('secondary screens are loaded on demand', async () => {
  const main = await readFile(new URL('../src/main.tsx', import.meta.url), 'utf8');
  assert.match(main, /import\(["']\.\/messages-ui["']\)/);
  assert.match(main, /import\(["']\.\/platform-ui["']\)/);
  assert.doesNotMatch(main, /from ["']\.\/messages-ui["']/);
  assert.doesNotMatch(main, /from ["']\.\/platform-ui["']/);
});
