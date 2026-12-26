import { test, expect } from '@playwright/test';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

test('language selection lives in Settings and updates the interface', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  await page.route('**/me/language', async route => {
    await route.fulfill({
      status: 200,
      headers: {
        'access-control-allow-origin': 'http://127.0.0.1:5389',
        'access-control-allow-credentials': 'true',
        'access-control-allow-methods': 'PATCH,OPTIONS',
        'access-control-allow-headers': 'authorization,content-type',
      },
      json: { appLanguage: 'ru' },
    });
  });
  for (const width of [360, 390, 393, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    await expect(page.getByRole('button', { name: /App language/ })).toHaveCount(0);
    await page.getByRole('button', { name: /Settings/ }).click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await page.getByRole('button', { name: /App language/ }).click();
    await page.getByRole('button', { name: 'Русский', exact: true }).click();
    await expect(page.getByRole('button', { name: /Язык приложения/ })).toBeVisible();
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(page.getByRole('button', { name: /Настройки/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Язык приложения/ })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});
