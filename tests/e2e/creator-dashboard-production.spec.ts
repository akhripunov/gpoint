import { test, expect } from './test';
import { creatorPage, apiRead } from './helpers';
import type { CreatorEarningsSummaryDTO } from '../../packages/contracts/src/index';

test('default creator dashboard route renders live metrics and never exposes preview fixtures', async ({ page }) => {
  let serverImportMode = 'HASHTAG';
  let serverImportPaused = false;
  const importPatches: Array<Record<string, unknown>> = [];
  await page.route('**/age-assurance/state', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ required: false, eligible: true, status: 'verified', method: 'e2e', jurisdiction: 'test', assertedAt: null, expiresAt: null, selfAttestationAllowed: false }),
  }));
  await page.route('**/creator/me/telegram-channel', async (route) => {
    if (route.request().method() === 'PATCH') {
      const patch = route.request().postDataJSON();
      importPatches.push(patch);
      if (typeof patch.importMode === 'string') serverImportMode = patch.importMode;
      if (typeof patch.importPaused === 'boolean') serverImportPaused = patch.importPaused;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ id: 'e2e-channel', title: 'E2E Channel', username: 'e2e-channel', status: 'CONNECTED', importMode: serverImportMode, importPaused: serverImportPaused, importHashtag: 'gpoint', lastSuccessfulIngestAt: null, lastError: null }),
    });
  });
  await page.route('**/creator/channel/reverify', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ requestId: 'e2e-request', challengeId: 'e2e-challenge' }),
  }));
  await creatorPage(page, 'creator-dashboard-production-route');

  await expect(page.locator('.creator-dashboard')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Creator analytics overview' })).toBeVisible();
  await expect(page.getByText('EARNINGS THIS MONTH', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Creator Dashboard' })).toBeVisible();
  await expect(page.getByText('CREATOR TOOLS', { exact: true })).toBeVisible();
  await expect(page.getByText('Followers', { exact: true })).toBeVisible();
  await expect(page.getByText('Profile views', { exact: true })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Telegram import' })).toBeChecked();
  await expect(page.locator('.creator-dashboard-ai-card')).toHaveCount(0);
  await expect(page.getByText('AI Assistant', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'View profile' })).toHaveAttribute('href', /\/model\/e2e-creator-/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'test-results/creator-dashboard-v2-base-ui-overview-without-ai-assistant-390.png', scale: 'css' });
  const importSwitch = page.getByRole('switch', { name: 'Telegram import' });
  await importSwitch.click();
  await expect(importSwitch).not.toBeChecked();
  await expect(page.getByText('Telegram connected', { exact: true })).toBeVisible();
  await expect.poll(() => serverImportPaused).toBe(true);
  expect(serverImportMode).toBe('HASHTAG');
  expect(importPatches.at(-1)).toEqual({ importPaused: true });
  await importSwitch.click();
  await expect(importSwitch).toBeChecked();
  await expect.poll(() => serverImportPaused).toBe(false);
  expect(serverImportMode).toBe('HASHTAG');
  expect(importPatches.at(-1)).toEqual({ importPaused: false });
  const dashboard = page.getByRole('region', { name: 'Creator tools' });
  for (const label of ['Overview', 'Messages', 'Earnings', 'My AI', 'Content', 'Settings']) {
    await expect(dashboard.getByRole('tab', { name: label, exact: true })).toBeVisible();
  }
  expect(await dashboard.getByRole('tab', { name: 'Settings', exact: true }).evaluate((element) => element.getBoundingClientRect().height), 'Dashboard tabs should meet the 44px touch target').toBeGreaterThanOrEqual(44);
  await expect(page.getByText('LOCAL PREVIEW FIXTURE', { exact: true })).toHaveCount(0);
  await expect(page.getByText('$12,847', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Creator workspace active', { exact: true })).toHaveCount(0);

  await dashboard.getByRole('tab', { name: 'Messages', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Creator messages are not available yet' })).toBeVisible();
  await page.getByRole('heading', { name: 'Creator messages are not available yet' }).click();
  await page.screenshot({ path: 'test-results/creator-dashboard-v2-base-ui-messages-390.png', scale: 'css' });
  await dashboard.getByRole('tab', { name: 'Earnings', exact: true }).click();
  const earnings = page.getByRole('region', { name: 'Creator earnings' });
  await expect(earnings).toBeVisible();
  const summary = await apiRead<CreatorEarningsSummaryDTO>(page, '/creator/me/earnings');
  const own = await apiRead<{ creator: { id: string } }>(page, '/creator/me');
  expect(summary.creatorId).toBe(own.creator.id);
  expect(summary.accounting).toEqual({ status: 'unavailable', unit: 'XTR', thisMonthStars: null, lifetimeStars: null, withdrawableStars: null, historyStatus: 'not_active' });
  expect(summary.payments).toEqual({ status: 'disabled', unit: 'XTR' });
  expect(summary.sources).toEqual({ conversations: 'coming_soon', paidContent: 'coming_soon', tips: 'coming_soon', referrals: 'coming_soon' });
  for (const name of ['Conversations', 'Paid content', 'Tips', 'Referrals']) await expect(earnings.getByText(name, { exact: true })).toBeVisible();
  await expect(earnings.getByText('Earn from users you invite to GPoint', { exact: true })).toBeVisible();
  await expect(earnings.getByLabel('Total earnings unavailable')).toHaveText('—');
  await expect(earnings.getByLabel('Available for withdrawal unavailable')).toHaveText('—');
  await expect(earnings.locator('.creator-earnings-source-total')).toHaveText(['—', '—', '—', '—']);
  await expect(earnings.getByText('No transactions yet')).toBeVisible();
  await expect(earnings.getByRole('button', { name: 'Withdraw funds' })).toBeDisabled();
  await page.screenshot({ path: 'test-results/creator-dashboard-v2-base-ui-earnings-390.png', scale: 'css' });
  await dashboard.getByRole('tab', { name: 'Content', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Create a post' })).toBeVisible();
  await page.screenshot({ path: 'test-results/creator-dashboard-v2-base-ui-content-390.png', scale: 'css' });
  await dashboard.getByRole('tab', { name: 'My AI', exact: true }).click();
  await expect(page.getByText('Loading Persona Genome…', { exact: true })).toBeHidden({ timeout: 10_000 });
  await page.screenshot({ path: 'test-results/creator-dashboard-v2-base-ui-my-ai-390.png', scale: 'css' });
  await dashboard.getByRole('tab', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save settings', exact: false })).toBeVisible();
  await page.screenshot({ path: 'test-results/creator-dashboard-v2-base-ui-settings-390.png', scale: 'css' });
  const importMode = page.getByRole('combobox', { name: 'Import mode' });
  expect(await importMode.evaluate((element) => element.getBoundingClientRect().height), 'Import mode hit area should meet the 44px touch target').toBeGreaterThanOrEqual(44);
  await importMode.click();
  const importPopup = page.getByRole('listbox');
  await expect(importPopup.getByRole('option', { name: 'Hashtag', exact: true })).toBeVisible();
  expect(await importPopup.evaluate((element) => !document.querySelector('.app-shell')?.contains(element)), 'Base UI select should portal outside the clipped app shell').toBe(true);
  await importPopup.getByRole('option', { name: 'Hashtag', exact: true }).click();
  await expect(importMode).toContainText('Hashtag');
  const disconnectTrigger = page.getByRole('button', { name: 'Disconnect channel' });
  await disconnectTrigger.click();
  const disconnectDialog = page.getByRole('alertdialog', { name: 'Disconnect this channel?' });
  await expect(disconnectDialog).toBeVisible();
  expect(await disconnectDialog.evaluate((element) => !document.querySelector('.app-shell')?.contains(element)), 'Base UI alert dialog should portal outside the clipped app shell').toBe(true);
  await page.keyboard.press('Escape');
  await expect(disconnectDialog).toBeHidden();
  await expect(disconnectTrigger).toBeFocused();
  for (const [width, height] of [[360, 800], [390, 844], [393, 852], [430, 932]]) {
    await page.setViewportSize({ width, height });
    await expect(dashboard.getByRole('tab', { name: 'Settings', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `horizontal overflow at ${width}px`).toBe(true);
  }
  await dashboard.getByRole('tab', { name: 'Overview', exact: true }).click();
  await expect(page.locator('.creator-dashboard-ai-card')).toHaveCount(0);
});
