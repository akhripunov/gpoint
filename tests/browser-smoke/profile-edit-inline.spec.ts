import { test, expect } from '@playwright/test';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

test('profile editing expands in place, cancels and saves', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  let saved: { displayName?: string; username?: string } | undefined;
  await page.route('**/me/profile', async route => {
    if (route.request().method() === 'PATCH') saved = route.request().postDataJSON();
    await route.fulfill({
      headers: {
        'access-control-allow-origin': 'http://127.0.0.1:5389',
        'access-control-allow-credentials': 'true',
        'access-control-allow-methods': 'PATCH,OPTIONS',
        'access-control-allow-headers': 'authorization,content-type',
      },
      json: { displayName: 'Updated Name', username: 'updated-name' },
    });
  });
  for (const width of [360, 390, 393, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    const edit = page.getByRole('button', { name: 'Edit Profile' });
    await expect(edit).toHaveAttribute('aria-expanded', 'false');
    await edit.click();
    await expect(edit).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByText('MY PROFILE', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Explore plans' })).toBeVisible();
    await page.getByLabel('Display name').fill('Draft Name');
    await edit.click();
    await expect(edit).toHaveAttribute('aria-expanded', 'false');
    await edit.click();
    await expect(page.getByLabel('Display name')).not.toHaveValue('Draft Name');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(edit).toHaveAttribute('aria-expanded', 'false');
    await edit.click();
    await page.getByLabel('Display name').fill('Updated Name');
    await page.getByLabel('Username').fill('updated-name');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(edit).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.profile-name-block h1')).toHaveText('Updated Name');
    expect(saved).toEqual({ displayName: 'Updated Name', username: 'updated-name' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});
