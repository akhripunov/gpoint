import { test, expect } from './test';
import { adminPage, creatorPage, expectEmptyImportedContent } from './helpers';

test('creator dashboard exposes the canonical workspace surface', async ({ page }) => {
  await creatorPage(page, 'happy');
  const dashboard = page.getByRole('region', { name: 'Creator Dashboard' });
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
  const settings = page.getByRole('region', { name: 'Connect Telegram channel' });
  await expect(settings.getByRole('heading', { name: 'Connect your Telegram channel' })).toBeVisible();
  await expect(settings.getByRole('button', { name: 'Connect channel' })).toBeVisible();
  await expect(dashboard.getByText('Public profile:', { exact: false })).toHaveCount(0);
  await expect(dashboard.getByLabel('Creator display name')).toHaveCount(0);
  await expect(dashboard.getByRole('combobox', { name: 'Publication mode' })).toHaveCount(0);
  await dashboard.getByRole('tab', { name: 'Content', exact: true }).click();
  await expectEmptyImportedContent(page);
  const content = page.getByRole('region', { name: 'Imported Content' });
  for (const filter of ['Posts', 'Reels', 'Total imported']) {
    await content.getByRole('button', { name: filter, exact: true }).click();
    await expect(content.getByRole('button', { name: filter, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(content.getByText('No imported content yet.', { exact: true })).toBeVisible();
    await expect(content.getByLabel('Imported content totals').locator('.imported-content-stat strong')).toHaveText(['0', '0', '0', '0']);
  }
  await dashboard.getByRole('tab', { name: 'Overview', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Creator analytics overview' })).toBeVisible();
});

test('admin can inspect moderation queues from the browser', async ({ page }) => {
  await adminPage(page);
  await page.getByRole('button', { name: 'Content', exact: true }).click();
  await page.getByRole('button', { name: 'VIP', exact: true }).click();
  await expect(page.getByRole('button', { name: 'VIP', exact: true })).toBeVisible();
});
