import { test, expect } from './test';
import { creatorPage } from './helpers';

test('channel selection can be cancelled and reopened after navigating away', async ({ page }) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: `window.Telegram = { WebApp: { version: '9.6', initData: '', initDataUnsafe: {}, ready() {},
      requestChat(id, cb) {
        if (window.chatOpen) throw Error('WebAppRequestChatOpened');
        window.chatOpen = true;
        window.finishChat = result => { window.chatOpen = false; cb(result); };
      }
    } };`
  }));
  let disconnected = false;
  let verified = false;
  await page.route('**/creator/me/telegram-channel', route => {
    if (route.request().method() === 'DELETE') disconnected = true;
    return route.fulfill({ json: { id: 'channel', title: 'Test channel', status: 'CONNECTED' } });
  });
  await page.route('**/creator/channel/reverify', route => route.fulfill({ json: { requestId: 'prepared', challengeId: 'challenge', expiresAt: new Date(Date.now()+600000).toISOString() } }));
  await page.route('**/creator/channel/selection/challenge', route => route.fulfill({ json: { status: verified ? 'CONNECTED' : 'READY' } }));
  await creatorPage(page, 'channel-reverify');
  const dashboard = page.getByRole('region', { name: 'Creator Dashboard' });
  await dashboard.getByRole('tab', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Re-verify' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).chatOpen)).toBe(true);
  await page.evaluate(() => (window as any).finishChat(false));
  await expect(page.getByRole('button', { name: 'Re-verify' })).toBeEnabled();
  await dashboard.getByRole('tab', { name: 'Overview' }).click();
  await dashboard.getByRole('tab', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Re-verify' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).chatOpen)).toBe(true);
  await dashboard.getByRole('tab', { name: 'Overview' }).click();
  await dashboard.getByRole('tab', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Re-verify' }).click();
  await expect(page.getByText('Telegram channel selector is already open. Close it and try again.')).toBeVisible();
  await page.evaluate(() => (window as any).finishChat(false));
  await page.getByRole('button', { name: 'Re-verify' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).chatOpen)).toBe(true);
  verified = true;
  await page.evaluate(() => (window as any).finishChat(true));
  await expect(page.getByText('Connection verified.')).toBeVisible();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(disconnected).toBe(false);
});
