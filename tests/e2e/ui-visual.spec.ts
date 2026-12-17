import { test, expect, useDefaultAgeAssuranceState, useDeterministicTelegramSdk } from './test';
import fs from 'node:fs';
import path from 'node:path';
import { creatorPage, expectEmptyImportedContent } from './helpers';
import type { Page } from '@playwright/test';

async function captureCreatorDashboard(page: Page, shot: (name: string) => Promise<Buffer>) {
  const dashboard = page.getByRole('region', { name: 'Creator Dashboard' });
  await expect(page.getByRole('region', { name: 'Creator analytics overview' })).toBeVisible();
  await shot('creator-overview');
  await dashboard.getByRole('tab', { name: 'Settings', exact: true }).click();
  const connection = dashboard.getByRole('region', { name: 'Connect Telegram channel', exact: true });
  await expect(connection.getByRole('heading', { name: 'Connect your Telegram channel' })).toBeVisible();
  await expect(connection.getByRole('button', { name: 'Connect channel', exact: true })).toBeEnabled();
  await shot('creator-settings');
  await dashboard.getByRole('tab', { name: 'Content', exact: true }).click();
  await expectEmptyImportedContent(page);
  await shot('creator-content');
  await dashboard.getByRole('tab', { name: 'Earnings', exact: true }).click();
  const earnings = page.getByRole('region', { name: 'Creator earnings' });
  await expect(earnings).toBeVisible();
  await expect(earnings.getByLabel('Total earnings unavailable')).toHaveText('—');
  await expect(earnings.getByText('No transactions yet')).toBeVisible();
  await expect(earnings.getByRole('button', { name: 'Withdraw funds' })).toBeDisabled();
  await shot('creator-earnings');
}

test('captures the reusable GPoint UI foundation surfaces', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const outputDir = path.join(process.cwd(), 'test-results', 'ui-foundation');
  fs.mkdirSync(outputDir, { recursive: true });
  const prefix = `${test.info().project.name}-${page.viewportSize()?.width}`;
  const shot = (name: string) => page.screenshot({ path: path.join(outputDir, `${prefix}-${name}.png`), fullPage: true });

  await page.goto('/');
  await expect(page.locator('.app-shell')).toBeVisible();
  await shot('for-you');

  await page.getByRole('button', { name: 'Reels', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Reels', exact: true })).toBeVisible();
  await shot('reels');

  await page.getByRole('button', { name: 'Explore', exact: true }).click();
  await shot('explore');

  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await shot('profile');

  await creatorPage(page, 'visual-dashboard');
  await captureCreatorDashboard(page, shot);

  if (test.info().project.name === 'chromium-mobile') {
    const phone390 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page390 = await phone390.newPage();
    await useDeterministicTelegramSdk(page390);
    await useDefaultAgeAssuranceState(page390);
    const shot390 = (name: string) => page390.screenshot({ path: path.join(outputDir, `chromium-mobile-390-${name}.png`), fullPage: true });
    await page390.goto('/');
    await expect(page390.locator('.app-shell')).toBeVisible();
    await shot390('for-you');
    await page390.getByRole('button', { name: 'Reels', exact: true }).click();
    await shot390('reels');
    await page390.getByRole('button', { name: 'Explore', exact: true }).click();
    await shot390('explore');
    await page390.getByRole('button', { name: 'Profile', exact: true }).click();
    await shot390('profile');
    await creatorPage(page390, 'visual-dashboard-390');
    await captureCreatorDashboard(page390, shot390);
    await phone390.close();

    for (const viewport of [{ width: 393, height: 852 }, { width: 430, height: 932 }, { width: 360, height: 800 }]) {
      const phone = await browser.newContext({ viewport });
      const phonePage = await phone.newPage();
      await useDeterministicTelegramSdk(phonePage);
      await useDefaultAgeAssuranceState(phonePage);
      await creatorPage(phonePage, `visual-dashboard-${viewport.width}`);
      await phonePage.screenshot({ path: path.join(outputDir, `chromium-mobile-${viewport.width}-creator-overview.png`), fullPage: true });
      await phone.close();
    }
  }
});
