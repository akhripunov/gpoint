import { test, expect } from './test';
import { creatorPage } from './helpers';

test('reverification of an existing channel never opens the native selector', async ({ page }) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: `window.Telegram = { WebApp: { version: '9.6', initData: '', initDataUnsafe: {}, ready() {},
      requestChat() { window.nativeSelectorCalled = true; throw Error('WebAppRequestChatOpened'); }
    } };`
  }));
  let disconnected = false;
  let attempts = 0;
  await page.route('**/creator/me/telegram-channel', route => {
    if (route.request().method() === 'DELETE') disconnected = true;
    return route.fulfill({ json: { id: 'channel', title: 'Test channel', status: 'CONNECTED' } });
  });
  await page.route('**/creator/channel/reverify', route => {
    attempts++;
    return route.fulfill({ json: { status: 'CONNECTED' } });
  });
  await creatorPage(page, 'channel-reverify-v2');
  const dashboard = page.getByRole('region', { name: 'Creator Dashboard' });
  await dashboard.getByRole('tab', { name: 'Settings' }).click();
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Re-verify' }).click();
    await expect(page.getByText('Connection verified.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Re-verify' })).toBeEnabled();
  }
  await dashboard.getByRole('tab', { name: 'Overview' }).click();
  await dashboard.getByRole('tab', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Re-verify' }).click();
  await expect(page.getByText('Connection verified.')).toBeVisible();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as any).nativeSelectorCalled)).toBeUndefined();
  expect(attempts).toBe(4);
  expect(disconnected).toBe(false);
});
