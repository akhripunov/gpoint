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
  const controls = platform.slice(platform.indexOf('export function TelegramChannelControls'), platform.indexOf('export function TelegramImportSettings'));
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
  assert.match(dashboard, /CreatorImportToggle/);
  assert.match(dashboard, /Profile settings/);
  assert.match(dashboard, /CreatorEarningsPanel/);
  assert.match(dashboard, /<CreatorMessagesPanel \/>/);
  assert.doesNotMatch(dashboard, /Submit for Moderation/);
  assert.doesNotMatch(dashboard, /Under review/);
  assert.doesNotMatch(dashboard, /Recommendation controls/);
});

test('connected Telegram channel card exposes operational settings', async () => {
  const platform = await readFile(join(root, 'src', 'platform-ui.tsx'), 'utf8');
  assert.match(platform, /MY TELEGRAM CHANNEL/);
  assert.match(platform, /c\.title/);
  assert.match(platform, /status="Connected"/);
  assert.match(platform, /<TelegramChannelCard/);
  assert.match(platform, /lastSync=/);
  assert.match(platform, /export function TelegramImportSettings/);
  assert.match(platform, /disabled={!dirty \|\| update\.isPending}/);
});

test('disconnected creator channels use native selection so existing bot membership can be reconnected', async () => {
  const client = await readFile(join(root, 'src', 'api', 'client.ts'), 'utf8');
  const platform = await readFile(join(root, 'src', 'platform-ui.tsx'), 'utf8');
  assert.match(client, /prepareCreatorChannelSelection/);
  assert.match(client, /requestCreatorTelegramChannel/);
  assert.match(client, /creatorChannelSelectionStatus/);
  const controls = platform.slice(platform.indexOf('export function TelegramChannelControls'), platform.indexOf('export function TelegramImportSettings'));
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
  assert.match(overview, /<CreatorImportToggle/);
  assert.doesNotMatch(overview, /creator-dashboard-ai-card|AI Assistant status|AI status unavailable/);
  assert.doesNotMatch(overview, /<WorkspaceStatusCard/);
  assert.match(dashboard, /queryFn: creatorDashboard/);
  assert.match(dashboard, /queryFn: creatorAnalytics, enabled: tab === "Overview"/);
});

test('Persona Genome editor is separate from public profile settings and can target an owner-approved test persona', async () => {
  const platform = await readFile(join(root, 'src', 'platform-ui.tsx'), 'utf8');
  const dashboard = platform.slice(platform.indexOf('export function CreatorWorkspaceDashboard'));
  assert.match(dashboard, /tab === 'My AI'/);
  assert.match(dashboard, /Persona Genome/);
  assert.match(dashboard, /creatorPersonas/);
  assert.match(dashboard, /isTestPersona \? " — isolated test persona"/);
  assert.match(dashboard, /Character biography/);
  assert.match(dashboard, /Character age/);
  assert.match(dashboard, /Communication style/);
  assert.match(dashboard, /Character interests/);
  assert.match(dashboard, /Character habits/);
  assert.match(dashboard, /Character gender/);
  assert.match(dashboard, /Character hometown/);
  assert.match(dashboard, /Employment level/);
  assert.match(dashboard, /Outdoor preference/);
  assert.doesNotMatch(dashboard, /Native Eros Character JSON/);
  assert.doesNotMatch(dashboard, /JSON\.parse\(genome/);
  assert.match(dashboard, /does not edit your public profile or clear subscriber relationships and memories/);
  assert.match(dashboard, /Profile settings/);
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
