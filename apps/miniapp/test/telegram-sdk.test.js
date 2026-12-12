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

test('creator onboarding uses the official startchannel deep link', async () => {
  const client = await readFile(join(root, 'src/api/client.ts'), 'utf8');
  const main = await readFile(join(root, 'src/main.tsx'), 'utf8');
  assert.match(client, /openTelegramLink/);
  assert.match(client, /https:\/\/t\.me\/gpointappbot\?startchannel&admin=post_messages/);
  assert.doesNotMatch(client, /thegpointbot/);
  assert.match(client, /startchannel&admin=post_messages/);
  assert.match(client, /creator\/channel\/start/);
  assert.doesNotMatch(main, /Prepare channel selector/);
  assert.match(main, /Connect Telegram channel/);
  assert.match(main, /openTelegramStartChannel/);
  assert.doesNotMatch(main, /NativeCreatorOnboardingBridge/);
  assert.match(main, /state === "IDLE"/);
  assert.match(main, /WAITING_FOR_CHANNEL/);
  assert.match(main, /telegramChannelConnectionStatus/);
  assert.match(main, /deadline > Date\.now\(\) \? 1500 : false/);
  assert.match(main, /Channel connected/);
  assert.match(main, /Continue to Creator tools/);
  assert.match(main, /Try again/);
  assert.doesNotMatch(main, /requestCreatorTelegramChannel/);
});

test('disconnected channel control uses the native Telegram selector', async () => {
  const client = await readFile(join(root, 'src', 'api', 'client.ts'), 'utf8');
  const platform = await readFile(join(root, 'src', 'platform-ui.tsx'), 'utf8');
  assert.match(client, /prepareCreatorChannelSelection/);
  assert.match(client, /requestCreatorTelegramChannel/);
  assert.match(client, /creatorChannelSelectionStatus/);
  const controls = platform.slice(platform.indexOf('export function TelegramChannelControls'), platform.indexOf('function CreatorImportControls'));
  assert.match(controls, /prepareCreatorChannelSelection/);
  assert.match(controls, /requestCreatorTelegramChannel/);
  assert.match(controls, /creatorChannelSelectionStatus/);
  assert.doesNotMatch(controls, /openTelegramStartChannel/);
});

test('connected creators get a dedicated workspace without moderation or recommendation controls', async () => {
  const main = await readFile(join(root, 'src', 'main.tsx'), 'utf8');
  const platform = await readFile(join(root, 'src', 'platform-ui.tsx'), 'utf8');

  assert.match(main, /GPoint is connected and ready to import new posts automatically\./);
  assert.match(main, /Continue to Creator tools/);
  assert.match(main, /<CreatorWorkspaceDashboard \/>/);
  assert.doesNotMatch(main, /<PlatformDashboard \/>/);

  const dashboardStart = platform.indexOf('export function CreatorWorkspaceDashboard');
  assert.notEqual(dashboardStart, -1);
  const dashboard = platform.slice(dashboardStart);
  assert.match(dashboard, /CreatorDashboardSummary/);
  assert.match(dashboard, /'Overview', 'Messages', 'Earnings', 'My AI', 'Content', 'Settings'/);
  assert.match(dashboard, /CreatorImportControls/);
  assert.match(dashboard, /tab === 'Settings'.*TelegramChannelControls/s);
  assert.match(dashboard, /CreatorEarningsPanel/);
  assert.match(dashboard, /<CreatorMessagesPanel \/>/);
  assert.doesNotMatch(dashboard, /Submit for Moderation/);
  assert.doesNotMatch(dashboard, /Under review/);
  assert.doesNotMatch(dashboard, /Recommendation controls/);
});

test('Settings exposes only Telegram channel controls and keeps import management on Overview', async () => {
  const platform = await readFile(join(root, 'src', 'platform-ui.tsx'), 'utf8');
  const controlsStart = platform.indexOf('export function TelegramChannelControls');
  const controlsEnd = platform.indexOf('function CreatorChannelSelectionAction', controlsStart);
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

test('disconnected creator channels use native selection so existing bot membership can be reconnected', async () => {
  const client = await readFile(join(root, 'src', 'api', 'client.ts'), 'utf8');
  const platform = await readFile(join(root, 'src', 'platform-ui.tsx'), 'utf8');
  assert.match(client, /prepareCreatorChannelSelection/);
  assert.match(client, /requestCreatorTelegramChannel/);
  assert.match(client, /creatorChannelSelectionStatus/);
  const controlsStart = platform.indexOf('export function TelegramChannelControls');
  const controlsEnd = platform.indexOf('function CreatorImportControls', controlsStart);
  const controls = platform.slice(controlsStart, controlsEnd);
  assert.match(controls, /prepareCreatorChannelSelection/);
  assert.match(controls, /requestCreatorTelegramChannel/);
  assert.match(controls, /creatorChannelSelectionStatus/);
  assert.doesNotMatch(controls, /openTelegramStartChannel/);
});

test('creator workspace keeps Telegram connection details in the channel panel', async () => {
  const platform = await readFile(join(root, 'src', 'platform-ui.tsx'), 'utf8');
  const controlsStart = platform.indexOf('export function TelegramChannelControls');
  const settingsStart = platform.indexOf('function CreatorChannelSelectionAction', controlsStart);
  assert.notEqual(controlsStart, -1);
  assert.notEqual(settingsStart, -1);
  const controls = platform.slice(controlsStart, settingsStart);
  assert.match(controls, /queryKey: \["telegram-channel"\]/);
  assert.match(controls, /queryFn: telegramChannel/);
  assert.match(controls, /status="Connected"/);
  assert.match(controls, /CreatorReverifyAction/);
});

test('production creator overview uses real dashboard data instead of the local-only status screen', async () => {
  const platform = await readFile(join(root, 'src', 'platform-ui.tsx'), 'utf8');
  const dashboardStart = platform.indexOf('export function CreatorWorkspaceDashboard');
  assert.notEqual(dashboardStart, -1);
  const dashboard = platform.slice(dashboardStart);
  const overviewStart = dashboard.indexOf("{tab === 'Overview'");
  const nextTabStart = dashboard.indexOf("{tab === 'Messages'", overviewStart);
  assert.notEqual(overviewStart, -1);
  assert.notEqual(nextTabStart, -1);
  const overview = dashboard.slice(overviewStart, nextTabStart);

  assert.match(overview, /<CreatorDashboardSummary[^>]*data=\{dashboard\.data\?\.stats\}[^>]*analytics=\{analytics\.data\}/);
  assert.match(overview, /<CreatorImportControls \/>/);
  assert.doesNotMatch(overview, /creator-dashboard-ai-card|AI Assistant status|AI status unavailable/);
  assert.doesNotMatch(overview, /<WorkspaceStatusCard/);
  assert.match(dashboard, /queryFn: creatorDashboard/);
  assert.match(dashboard, /queryFn: creatorAnalytics, enabled: tab === "Overview"/);
});

test('My AI uses the guided personalization sections and hides technical Genome fields', async () => {
  const platform = await readFile(join(root, 'src', 'platform-ui.tsx'), 'utf8');
  const dashboard = platform.slice(platform.indexOf('export function CreatorWorkspaceDashboard'));
  assert.match(dashboard, /tab === 'My AI'/);
  assert.match(dashboard, /CreatorMyAiPanel/);
  const myAi = platform.slice(platform.indexOf('function CreatorMyAiPanel'), platform.indexOf('export function CreatorWorkspaceDashboard'));
  assert.match(myAi, /Personalize your AI/);
  assert.match(myAi, /Tell us about yourself/);
  assert.match(myAi, /What are you like\?/);
  assert.match(myAi, /How do you usually chat\?/);
  assert.match(myAi, /Save personalization/);
  assert.match(myAi, /filter\(\(persona\) => !persona\.isTestPersona\)/);
  assert.match(myAi, /selectedPersona\?\.telegramConnected/);
  assert.match(myAi, /beforeunload/);
  assert.doesNotMatch(myAi, /Persona Genome|Attachment style|Narcissistic traits|World setting/);
  assert.match(myAi, /creator-my-ai-test-card/);
  assert.match(myAi, /Start test chat/);
  assert.doesNotMatch(dashboard, /Persona Genome|Character biography|Character age|Employment level/);
  assert.match(platform, /Telegram channel settings/);
});

test('authenticated app passes the single authenticated user into the app shell', async () => {
  const main = await readFile(join(root, 'src', 'main.tsx'), 'utf8');
  const appStart = main.indexOf('function App({ initialUser, onUserUpdate }');
  const authStart = main.indexOf('function AuthenticatedApp()');
  assert.notEqual(appStart, -1);
  assert.notEqual(authStart, -1);
  const app = main.slice(appStart, authStart);
  const authenticatedApp = main.slice(authStart);
  assert.doesNotMatch(app, /\bauth\(\)/);
  assert.match(authenticatedApp, /\.then\(\(authenticatedUser\) =>/);
  assert.match(authenticatedApp, /setUser\(authenticatedUser\)/);
  assert.match(authenticatedApp, /<App initialUser=\{user\} onUserUpdate=\{setUser\} \/>/);
  assert.match(app, /onUserUpdate=\{onUserUpdate\}/);
  assert.match(main, /onUserUpdate\(\{ \.\.\.user, \.\.\.next \}\)/);
});
