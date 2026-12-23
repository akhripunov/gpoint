import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

test('production entrypoint loads the Telegram WebApp SDK before the app', async () => {
  const html = await readFile(join(root, 'index.html'), 'utf8');
  const sdk = /<script defer src="https:\/\/telegram\.org\/js\/telegram-web-app\.js"><\/script>/;
  assert.match(html, sdk);
  assert.ok(html.indexOf(html.match(sdk)[0]) < html.indexOf('<script type="module"'));
});

test('Telegram native loader is dismissed on DOM bootstrap and after a late SDK arrival', async () => {
  const html = await readFile(join(root, 'index.html'), 'utf8');
  const client = await readFile(join(root, 'src/api/client.ts'), 'utf8');
  assert.match(html, /document\.addEventListener\("DOMContentLoaded"/);
  assert.match(html, /typeof app\.ready === "function"/);
  assert.match(html, /app\.ready\(\)/);
  assert.match(client, /function notifyTelegramReady\(webApp:TelegramWebApp\|undefined\)/);
  assert.match(client, /notifyTelegramReady\(webApp\);/);
  assert.match(client, /telegramReadyNotified=true/);
  assert.doesNotMatch(client, /if\(attempt===0\)webApp\?\.ready\?\.\(\)/);
});

test('API client disables conditional caching and bounds request time', async () => {
  const source = await readFile(join(root, 'src/api/client.ts'), 'utf8');
  assert.match(source, /cache:'no-store'/);
  assert.match(source, /setTimeout\(\(\)=>controller\.abort\(\),timeoutMs\)/);
});

test('media asset URLs resolve from the same origin, not the /api path base', async () => {
  const source = await readFile(join(root, 'src/api/client.ts'), 'utf8');
  assert.match(source, /new URL\(path,window\.location\.origin\)/);
  assert.doesNotMatch(source, /new URL\(path,apiBase\|\|window\.location\.origin\)/);
});

test('onboarding and reconnection use the shared startchannel screen', async () => {
  const client = await readFile(join(root, 'src', 'api', 'client.ts'), 'utf8');
  const screen = await readFile(join(root, 'src', 'channel-connection.tsx'), 'utf8');
  const main = await readFile(join(root, 'src', 'main.tsx'), 'utf8');
  const platform = await readFile(join(root, 'src', 'platform-ui.tsx'), 'utf8');
  assert.match(client, /https:\/\/t\.me\/gpointappbot\?startchannel&admin=post_messages/);
  assert.match(screen, /startTelegramChannelConnection\(agreement.data\?\.agreement\?\.version, recoverPrevious, resumeAttemptId\)/);
  assert.match(client, /pendingTelegramChannelConnection/);
  assert.match(screen, /openTelegramStartChannel/);
  assert.match(screen, /creatorAgreement/);
  assert.match(main, /<ChannelConnection/);
  assert.match(platform, /<ChannelConnection/);
});

test('Settings exposes only Telegram channel controls and keeps import management on Overview', async () => {
  const platform = await readFile(join(root, 'src', 'platform-ui.tsx'), 'utf8');
  const controlsStart = platform.indexOf('export function TelegramChannelControls');
  const controlsEnd = platform.indexOf('function CreatorReverifyAction', controlsStart);
  assert.notEqual(controlsStart, -1);
  assert.notEqual(controlsEnd, -1);
  const controls = platform.slice(controlsStart, controlsEnd);
  assert.match(controls, /Telegram channel settings/);
  assert.match(controls, /c\.title/);
  assert.match(platform, /status="Connected"/);
  assert.match(controls, /CreatorReverifyAction/);
  assert.match(controls, /Disconnect/);
  assert.doesNotMatch(controls, /@\{?channel\.username|lastSync|Profile and channel settings|TelegramImportSettings/);
  assert.match(platform, /function CreatorImportControls/);
  assert.doesNotMatch(platform, /export function TelegramImportSettings/);
});
