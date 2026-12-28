import { expect, test } from '@playwright/test';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

for (const allowed of [false, true]) {
  test('owner post removal menu ' + (allowed ? 'for owner' : 'for regular users'), async ({ page }) => {
    await installMiniAppBrowserMocks(page);
    let removed = false;
    const headers = { 'access-control-allow-origin': 'http://127.0.0.1:5389', 'access-control-allow-credentials': 'true',
      'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'authorization,content-type,accept-language' };
    await page.route('http://127.0.0.1:5399/owner/post-removal/**', async route => {
      const req = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (req.method() === 'POST') { removed = true; return route.fulfill({ headers, json: { removed: true } }); }
      return route.fulfill({ headers, json: { allowed } });
    });
    await page.goto('/');
    const card = page.locator('.post-card-v2').first();
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Post actions' }).click();
    const item = page.getByRole('menuitem', { name: 'Delete post' });
    if (!allowed) { await expect(item).toHaveCount(0); return; }
    await expect(item).toBeVisible();
    await item.click();
    const dialog = page.getByRole('dialog', { name: 'Delete post?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(removed).toBe(false);
    await card.getByRole('button', { name: 'Post actions' }).click();
    await item.click();
    await dialog.getByRole('button', { name: 'Delete post' }).click();
    await expect.poll(() => removed).toBe(true);
    await expect(card).toHaveCount(0);
  });
}
