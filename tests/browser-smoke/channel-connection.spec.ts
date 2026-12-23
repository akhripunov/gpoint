import { expect, test } from '@playwright/test';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

test('native selection stays in GPoint and resumes in the profile dashboard after reopening', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  await page.route('https://telegram.org/js/telegram-web-app.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: "window.Telegram = { WebApp: { version: '9.6', initData: '', initDataUnsafe: {}, ready() {}, requestChat(id, cb) { window.requestedChannel = id; cb(true); }, openTelegramLink() { window.openedChannelLink = true; } } };",
  }));
  let connected = false;
  let preparation: unknown;
  const cors = { 'access-control-allow-origin': 'http://127.0.0.1:5389', 'access-control-allow-credentials': 'true' };
  await page.route('http://127.0.0.1:5399/creator/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': '*' } });
    let data: unknown;
    if (path === '/creator/me') data = { creator: connected ? { id: 'creator', displayName: 'Creator', slug: 'creator', status: 'APPROVED' } : null, creatorRegistered: connected };
    else if (path === '/creator/channel/agreement') data = { agreement: null };
    else if (path === '/creator/channel/selection/pending') data = { challengeId: null };
    else if (path === '/creator/channel/selection/prepare') {
      preparation = route.request().postDataJSON();
      data = { requestId: 'native-button', challengeId: 'challenge', expiresAt: new Date(Date.now() + 600000).toISOString(), supported: true };
    } else if (path === '/creator/channel/selection/challenge') data = { status: connected ? 'CONNECTED' : 'READY' };
    else { await route.fallback(); return; }
    await route.fulfill({ status: 200, headers: cors, json: data });
  });
  await page.goto('/creator');
  await page.getByRole('button', { name: 'Connect channel', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).requestedChannel)).toBe('native-button');
  expect(await page.evaluate(() => (window as any).openedChannelLink)).toBeUndefined();
  expect(preparation).toEqual({ importConsentVersion: 'channel-rights-v4' });
  connected = true;
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Creator Dashboard' })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/creator');
});

test('cancelling native selection allows another attempt', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  await page.route('https://telegram.org/js/telegram-web-app.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: "window.Telegram = { WebApp: { version: '9.6', initData: '', initDataUnsafe: {}, ready() {}, requestChat(id, cb) { window.requestCount = (window.requestCount || 0) + 1; cb(false); } } };",
  }));
  const cors = { 'access-control-allow-origin': 'http://127.0.0.1:5389', 'access-control-allow-credentials': 'true' };
  let prepared = 0;
  await page.route('http://127.0.0.1:5399/creator/channel/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': '*' } });
    const data = path.endsWith('/agreement') ? { agreement: null } : path.endsWith('/pending') ? { challengeId: null } :
      path.endsWith('/prepare') ? { requestId: 'button', challengeId: 'challenge-' + ++prepared, expiresAt: new Date(Date.now() + 600000).toISOString(), supported: true } : { status: 'READY' };
    await route.fulfill({ status: 200, headers: cors, json: data });
  });
  await page.goto('/creator');
  const connect = page.getByRole('button', { name: 'Connect channel', exact: true });
  await connect.click();
  await expect(connect).toBeEnabled();
  await connect.click();
  await expect.poll(() => page.evaluate(() => (window as any).requestCount)).toBe(2);
  expect(prepared).toBe(2);
});

test('a silent Telegram selector can be stopped and retried without connecting a channel', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  await page.route('https://telegram.org/js/telegram-web-app.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: "window.Telegram = { WebApp: { version: '9.6', initData: '', initDataUnsafe: {}, ready() {}, requestChat(id, cb) { window.requestCount = (window.requestCount || 0) + 1; window.lastCallback = cb; } } };",
  }));
  const cors = { 'access-control-allow-origin': 'http://127.0.0.1:5389', 'access-control-allow-credentials': 'true' };
  let prepared = 0;
  const cancelled: string[] = [];
  await page.route('http://127.0.0.1:5399/creator/channel/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': '*' } });
    if (path.endsWith('/cancel')) cancelled.push(route.request().postDataJSON().challengeId);
    const data = path.endsWith('/agreement') ? { agreement: null } : path.endsWith('/pending') ? { challengeId: null } :
      path.endsWith('/prepare') ? { requestId: 'button', challengeId: 'challenge-' + ++prepared, expiresAt: new Date(Date.now() + 600000).toISOString(), supported: true } :
      path.endsWith('/cancel') ? { status: 'CANCELLED' } : { status: 'READY' };
    await route.fulfill({ status: 200, headers: cors, json: data });
  });
  await page.goto('/creator');
  const connect = page.getByRole('button', { name: 'Connect channel', exact: true });
  await connect.click();
  await expect(page.getByText('Waiting for channel selection…')).toBeVisible();
  await page.evaluate(() => { (window as any).oldCallback = (window as any).lastCallback; });
  await page.getByRole('button', { name: 'Cancel channel selection' }).click();
  await expect(page.getByRole('status')).toHaveText('Channel selection stopped. You can try again.');
  await expect(connect).toBeEnabled();
  await connect.click();
  await expect.poll(() => page.evaluate(() => (window as any).requestCount)).toBe(2);
  await page.evaluate(() => { (window as any).oldCallback(true); (window as any).lastCallback(false); });
  await expect(connect).toBeEnabled();
  expect(cancelled).toEqual(['challenge-1', 'challenge-2']);
  await expect(page.getByRole('region', { name: 'Creator Dashboard' })).toHaveCount(0);
});

test('a selection already received by the server continues verification when cancellation races', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  await page.route('https://telegram.org/js/telegram-web-app.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: "window.Telegram = { WebApp: { version: '9.6', initData: '', initDataUnsafe: {}, ready() {}, requestChat() {} } };",
  }));
  const cors = { 'access-control-allow-origin': 'http://127.0.0.1:5389', 'access-control-allow-credentials': 'true' };
  let selected = false;
  await page.route('http://127.0.0.1:5399/creator/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': '*' } });
    const data = path === '/creator/me' ? { creator: selected ? { id: 'creator', displayName: 'Creator', status: 'APPROVED' } : null, creatorRegistered: selected } :
      path.endsWith('/agreement') ? { agreement: null } : path.endsWith('/pending') ? { challengeId: null } :
      path.endsWith('/prepare') ? { requestId: 'button', challengeId: 'challenge', expiresAt: new Date(Date.now() + 600000).toISOString(), supported: true } :
      path.endsWith('/cancel') ? (selected = true, { status: 'SELECTED' }) : { status: selected ? 'CONNECTED' : 'READY' };
    await route.fulfill({ status: 200, headers: cors, json: data });
  });
  await page.goto('/creator');
  await page.getByRole('button', { name: 'Connect channel', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel channel selection' }).click();
  await expect(page.getByRole('region', { name: 'Creator Dashboard' })).toBeVisible();
});

test('a completed native selection is restored from the server without browser storage', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  let acknowledged = false;
  let pendingChecks = 0;
  const cors = { 'access-control-allow-origin': 'http://127.0.0.1:5389', 'access-control-allow-credentials': 'true' };
  await page.route('http://127.0.0.1:5399/creator/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': '*' } });
    let data: unknown;
    if (path === '/creator/me') data = { creator: { id: 'creator', displayName: 'Creator', status: 'APPROVED' }, creatorRegistered: true };
    else if (path === '/creator/channel/selection/pending') data = { challengeId: acknowledged || ++pendingChecks === 1 ? null : 'saved-native' };
    else if (path === '/creator/channel/selection/saved-native') data = { status: 'CONNECTED' };
    else if (path === '/creator/channel/selection/acknowledge') {
      expect(route.request().postDataJSON()).toEqual({ challengeId: 'saved-native' });
      acknowledged = true;
      data = { status: 'ACKNOWLEDGED' };
    } else { await route.fallback(); return; }
    await route.fulfill({ status: 200, headers: cors, json: data });
  });
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Creator Dashboard' })).toBeVisible({ timeout: 10000 });
  expect(new URL(page.url()).pathname).toBe('/creator');
  await expect.poll(() => acknowledged, { timeout: 10000 }).toBe(true);
});
