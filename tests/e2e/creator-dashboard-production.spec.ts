import { test, expect } from './test';
import { creatorPage, apiRead, expectEmptyImportedContent } from './helpers';
import type { CreatorEarningsSummaryDTO } from '../../packages/contracts/src/index';

test('default creator dashboard route renders live metrics and never exposes preview fixtures', async ({ page }) => {
  let serverImportMode = 'HASHTAG';
  let serverImportPaused = false;
  let serverImportHashtag: string | null = 'gpoint';
  let channelConnected = true;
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
      if (typeof patch.importHashtag === 'string' || patch.importHashtag === null) serverImportHashtag = patch.importHashtag;
    } else if (route.request().method() === 'DELETE') {
      channelConnected = false;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ id: 'e2e-channel', title: 'E2E Channel', username: 'e2e-channel', status: channelConnected ? 'CONNECTED' : 'DISCONNECTED', importMode: serverImportMode, importPaused: serverImportPaused, importHashtag: serverImportHashtag, lastSuccessfulIngestAt: null, lastError: null }),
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
  const dashboard = page.getByRole('region', { name: 'Creator Dashboard' });
  await expect(dashboard).toBeVisible();
  await expect(dashboard.locator('.dashboard-heading')).toHaveCount(0);
  await expect(dashboard.getByText('CREATOR TOOLS', { exact: true })).toHaveCount(0);
  await expect(dashboard.getByText('Manage your audience, earnings, AI and content.', { exact: true })).toHaveCount(0);
  const modeSwitch = page.locator('.gpoint-profile-mode-switch');
  const spacing = await modeSwitch.evaluate((element) => {
    const switchRect = element.getBoundingClientRect();
    const tabsRect = document.querySelector('.creator-dashboard-tabs')!.getBoundingClientRect();
    return tabsRect.top - switchRect.bottom;
  });
  expect(spacing).toBeCloseTo(14, 0);
  const profileModes = page.getByRole('tablist', { name: 'Profile mode' });
  await expect(profileModes.getByRole('tab', { name: 'Creator Dashboard' })).toHaveAttribute('aria-selected', 'true');
  await profileModes.getByRole('tab', { name: 'My Profile' }).click();
  await expect(page.getByText('MY PROFILE', { exact: true }).last()).toBeVisible();
  await expect(page.getByRole('button', { name: /Become a creator/ })).toHaveCount(0);
  await expect(profileModes.getByRole('tab', { name: 'My Profile' })).toHaveAttribute('aria-selected', 'true');
  await profileModes.getByRole('tab', { name: 'Creator Dashboard' }).click();
  await expect(dashboard).toBeVisible();

  await expect(page.getByText('Followers', { exact: true })).toBeVisible();
  await expect(page.getByText('Profile views', { exact: true })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Telegram import' })).toBeChecked();
  await expect(page.locator('.creator-dashboard-ai-card')).toHaveCount(0);
  await expect(page.getByText('AI Assistant', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'View profile' })).toHaveAttribute('href', /\/model\/e2e-creator-/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'test-results/creator-dashboard-v2-base-ui-overview-without-ai-assistant-390.png', scale: 'css' });
  await expect(dashboard.locator('.creator-dashboard-import-card')).toHaveCount(1);
  const overviewImportMode = page.getByRole('combobox', { name: 'Import mode' });
  await expect(overviewImportMode).toBeVisible();
  expect(await overviewImportMode.evaluate((element) => element.getBoundingClientRect().height), 'Import mode hit area should meet the 44px touch target').toBeGreaterThanOrEqual(44);
  await overviewImportMode.click();
  const overviewImportPopup = page.getByRole('listbox');
  await expect(overviewImportPopup.getByRole('option', { name: 'Auto', exact: true })).toBeVisible();
  await expect(overviewImportPopup.getByRole('option', { name: 'Hashtag', exact: true })).toBeVisible();
  await expect(overviewImportPopup.getByRole('option', { name: 'Manual', exact: true })).toHaveCount(0);
  expect(await overviewImportPopup.evaluate((element) => !document.querySelector('.app-shell')?.contains(element)), 'Base UI select should portal outside the clipped app shell').toBe(true);
  await overviewImportPopup.getByRole('option', { name: 'Hashtag', exact: true }).click();
  const overviewHashtag = page.getByRole('textbox', { name: 'Import hashtag' });
  await expect(overviewHashtag).toBeVisible();
  await overviewHashtag.fill('models-hub');
  await page.getByRole('button', { name: 'Save import settings' }).click();
  await expect.poll(() => serverImportHashtag).toBe('models-hub');
  expect(serverImportMode).toBe('HASHTAG');
  expect(importPatches.at(-1)).toEqual({ importMode: 'HASHTAG', importHashtag: 'models-hub' });
  const importSwitch = page.getByRole('switch', { name: 'Telegram import' });
  await importSwitch.click();
  await expect(importSwitch).not.toBeChecked();
  await expect(page.getByText('Telegram connected', { exact: true })).toBeVisible();
  await expect.poll(() => serverImportPaused).toBe(true);
  expect(serverImportMode).toBe('HASHTAG');
  expect(serverImportHashtag).toBe('models-hub');
  expect(importPatches.at(-1)).toEqual({ importPaused: true });
  await importSwitch.click();
  await expect(importSwitch).toBeChecked();
  await expect.poll(() => serverImportPaused).toBe(false);
  expect(serverImportMode).toBe('HASHTAG');
  expect(serverImportHashtag).toBe('models-hub');
  expect(importPatches.at(-1)).toEqual({ importPaused: false });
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
  await expect(earnings.getByText('Earn from creators you invite to GPoint', { exact: true })).toBeVisible();
  await expect(earnings.getByLabel('Total earnings unavailable')).toHaveText('—');
  await expect(earnings.getByLabel('Available for withdrawal unavailable')).toHaveText('—');
  await expect(earnings.locator('.creator-earnings-source-total')).toHaveText(['—', '—', '—', '—']);
  await expect(earnings.getByText('No transactions yet')).toBeVisible();
  await expect(earnings.getByRole('button', { name: 'Withdraw funds' })).toBeDisabled();
  await page.screenshot({ path: 'test-results/creator-dashboard-v2-base-ui-earnings-390.png', scale: 'css' });
  const earningsUrl = page.url();
  await earnings.getByRole('button', { name: 'Referrals, open earnings details' }).click();
  const referrals = page.getByRole('region', { name: 'Creator referral details' });
  await expect(referrals.getByText('Invite other creators to GPoint and earn 5% of their earnings for the first 12 months. Your rewards are paid by GPoint and do not reduce their income.', { exact: true })).toBeVisible();
  await expect(referrals.getByText('Referral link unavailable', { exact: true })).toBeVisible();
  await expect(referrals.getByRole('button', { name: 'Copy link' })).toBeDisabled();
  await expect(referrals.getByRole('button', { name: 'Share' })).toBeDisabled();
  await expect(referrals.getByLabel('Referral rewards unavailable')).toHaveText('— Stars');
  await expect(dashboard.getByRole('tab', { name: 'Earnings', exact: true })).toBeVisible();
  expect(page.url()).toBe(earningsUrl);
  await referrals.getByRole('button', { name: 'Back to revenue sources' }).click();
  await expect(earnings.getByRole('button', { name: 'Referrals, open earnings details' })).toBeVisible();
  expect(page.url()).toBe(earningsUrl);
  await dashboard.getByRole('tab', { name: 'Content', exact: true }).click();
  await expectEmptyImportedContent(page);
  await page.screenshot({ path: 'test-results/creator-dashboard-v2-base-ui-content-390.png', scale: 'css' });
  await dashboard.getByRole('tab', { name: 'My AI', exact: true }).click();
  await expect(page.getByText('Loading Persona Genome…', { exact: true })).toBeHidden({ timeout: 10_000 });
  await page.screenshot({ path: 'test-results/creator-dashboard-v2-base-ui-my-ai-390.png', scale: 'css' });
  await dashboard.getByRole('tab', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Telegram channel settings' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'E2E Channel', exact: true })).toBeVisible();
  await expect(page.getByText('Telegram channel', { exact: true })).toBeVisible();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await expect(page.getByText('@e2e-channel', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Last sync', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Creator display name')).toHaveCount(0);
  await expect(page.getByLabel('Creator handle')).toHaveCount(0);
  await expect(page.getByLabel('Creator bio')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save profile' })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Import mode' })).toHaveCount(0);
  await expect(page.locator('.creator-dashboard-import-card')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Re-verify' })).toBeVisible();
  const disconnectTrigger = page.getByRole('button', { name: 'Disconnect channel' });
  await disconnectTrigger.click();
  const disconnectDialog = page.getByRole('alertdialog', { name: 'Disconnect this channel?' });
  await expect(disconnectDialog).toBeVisible();
  await expect(disconnectDialog).toContainText('New posts will no longer be imported');
  await expect(disconnectDialog).toContainText('Previously imported GPoint posts, your character, memories, relationships, and conversations will remain');
  expect(await disconnectDialog.evaluate((element) => !document.querySelector('.app-shell')?.contains(element)), 'Base UI alert dialog should portal outside the clipped app shell').toBe(true);
  await disconnectDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(disconnectDialog).toBeHidden();
  await expect(disconnectTrigger).toBeFocused();
  await page.screenshot({ path: 'test-results/creator-dashboard-settings-v2-connected-390.png', scale: 'css' });
  for (const [width, height] of [[360, 800], [390, 844], [393, 852], [430, 932]]) {
    await page.setViewportSize({ width, height });
    await expect(dashboard.getByRole('tab', { name: 'Settings', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `horizontal overflow at ${width}px`).toBe(true);
  }
  await dashboard.getByRole('tab', { name: 'Overview', exact: true }).click();
  await expect(page.locator('.creator-dashboard-ai-card')).toHaveCount(0);
  // Disconnect preserves creator mode and the existing dashboard.
  await dashboard.getByRole('tab', { name: 'Settings', exact: true }).click();
  await disconnectTrigger.click();
  await disconnectDialog.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect.poll(() => channelConnected).toBe(false);
  await expect(profileModes).toBeVisible();
  await expect(page.getByRole('button', { name: /Become a creator/ })).toHaveCount(0);
  await expect(dashboard).toBeVisible();
  await expect(page.getByRole('button', { name: 'Disconnect channel' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Connect channel', exact: true })).toBeEnabled();
  await expect(page.getByRole('heading', { name: 'Connect your Telegram channel' })).toBeVisible();

});
