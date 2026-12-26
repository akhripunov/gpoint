import { test, expect } from '@playwright/test';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

test('profile subpages keep the back control beside the title', async ({ page }, testInfo) => {
  await installMiniAppBrowserMocks(page);
  await page.route('http://127.0.0.1:5399/me/stars/transactions**', route =>
    route.fulfill({ json: { paymentsEnabled: false, unit: 'XTR', items: [], nextCursor: null } }));
  for (const width of [360, 390, 393, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    for (const title of ['Settings', 'Payment history']) {
      await page.getByRole('button', { name: new RegExp(title) }).click();
      const header = page.locator('.gpoint-subpage-header');
      await expect(header.getByRole('heading', { name: title })).toBeVisible();
      if (title === 'Settings') {
        const card = page.locator('.profile-settings-page .profile-settings');
        const row = card.getByRole('button', { name: /App language/ });
        const cardBox = await card.boundingBox();
        const rowBox = await row.boundingBox();
        expect(cardBox && rowBox && cardBox.height - rowBox.height).toBeLessThan(32);
      }
      const back = header.getByRole('button', { name: /Back/ });
      const buttonBox = await back.boundingBox();
      const titleBox = await header.getByRole('heading').boundingBox();
      expect(buttonBox && titleBox && buttonBox.x + buttonBox.width <= titleBox.x).toBeTruthy();
      if (title === 'Payment history') await expect(page.getByText('No transactions yet')).toBeVisible();
      if (width === 390) await page.screenshot({ path: testInfo.outputPath(`${title.replaceAll(' ', '-')}.png`) });
      await back.click();
      await expect(page.getByRole('button', { name: /Settings/ })).toBeVisible();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});
