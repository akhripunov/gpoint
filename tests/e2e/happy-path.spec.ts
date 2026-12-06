import { test, expect } from './test';
import { adminPage, creatorPage } from './helpers';

test('creator dashboard exposes the canonical workspace surface', async ({ page }) => {
  await creatorPage(page, 'happy');
  const dashboard = page.getByRole('region', { name: 'Creator tools' });
  for (const name of ['Overview', 'Messages', 'Earnings', 'My AI', 'Content', 'Settings']) {
    await expect(dashboard.getByRole('tab', { name, exact: true })).toBeVisible();
  }
  await expect(page.locator('.gpoint-bottom-nav .gpoint-nav-label')).toHaveText(['For You', 'Reels', 'Messages', 'Explore', 'Profile']);
  await expect(page.getByRole('region', { name: 'Creator analytics overview' })).toBeVisible();
  await expect(page.getByText('Followers', { exact: true })).toBeVisible();
  await expect(page.getByText('Profile views', { exact: true })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Telegram import' })).toBeDisabled();
  await expect(page.getByRole('button', { name: /Submit for Moderation|Under review/ })).toHaveCount(0);

  await dashboard.getByRole('tab', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Profile and channel settings' })).toBeVisible();
  await expect(page.getByText('Public profile:', { exact: false })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Connect Telegram Channel' })).toBeVisible();
  await dashboard.getByRole('tab', { name: 'Content', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Create a post' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Posts', exact: true })).toBeVisible();
  await dashboard.getByRole('tab', { name: 'Overview', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Creator analytics overview' })).toBeVisible();
});

test('admin can inspect moderation queues from the browser', async ({ page }) => {
  await adminPage(page);
  await page.getByRole('button', { name: 'Content', exact: true }).click();
  await page.getByRole('button', { name: 'VIP', exact: true }).click();
  await expect(page.getByRole('button', { name: 'VIP', exact: true })).toBeVisible();
});
