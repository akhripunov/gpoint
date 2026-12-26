import { expect, test } from '@playwright/test';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

const cors = { 'access-control-allow-origin': 'http://127.0.0.1:5389', 'access-control-allow-credentials': 'true',
  'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' };

test('creator referral details show server data and copy the invitation', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const creator = { id: 'fixture', displayName: 'Models Hub', slug: 'models_hub', bio: '', status: 'APPROVED' };
  const link = 'https://t.me/gpoint_test_bot?startapp=mref_abcdefghijklmnopqrstuv';
  await page.route('http://127.0.0.1:5399/creator/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const json = path === '/creator/me' ? { creator, creatorRegistered: true, vip: null }
      : path === '/creator/me/dashboard' ? { creator, channel: null, stats: null, importedPosts: [] }
      : path === '/creator/me/telegram-channel' ? { id: 'fixture', title: 'Models Hub', status: 'CONNECTED', publicationMode: 'MINI_APP_AND_WEB', importPaused: false }
      : path === '/creator/me/analytics' ? { followers: 0, posts: 0, activeChats: 0 }
      : path === '/creator/me/earnings' ? { creatorId: 'fixture', screenStatus: 'ready',
        accounting: { status: 'unavailable', unit: 'XTR', thisMonthStars: null, lifetimeStars: null, withdrawableStars: null, historyStatus: 'not_active' },
        payments: { status: 'disabled', unit: 'XTR' }, sources: { conversations: 'coming_soon', paidContent: 'coming_soon', tips: 'coming_soon', referrals: 'coming_soon' },
        productionTips: { lifetimeNanoStars: '0' }, creatorReferralEarningsNanoStars: '4000000000', creatorReferralsAvailable: true }
      : path === '/creator/me/referrals' ? { available: true, link, invited: 2, active: 1, earnedNanoStars: '4000000000',
        creators: [{ id: 'other', displayName: 'Referred creator' }], history: [{ id: 'credit', amountNanoStars: '4000000000', createdAt: '2026-12-24T00:00:00Z' }] } : undefined;
    if (json === undefined) return route.fallback();
    return route.fulfill({ headers: cors, json });
  });
  await page.goto('/creator/dashboard');
  await page.getByRole('region', { name: 'Creator Dashboard' }).getByRole('tab', { name: 'Earnings', exact: true }).click();
  await page.getByRole('button', { name: 'Referrals, open earnings details' }).click();
  const details = page.getByRole('region', { name: 'Creator referral details' });
  await expect(details.getByText('Referred creator')).toBeVisible();
  await expect(details.getByText(link.replace(/^https?:\/\//, ''))).toBeVisible();
  await details.getByRole('button', { name: 'Copy link' }).click();
  await expect(details.getByRole('status')).toHaveText('Link copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  for (const width of [360, 390, 393, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(details.getByText('Your invite link')).toBeVisible();
    await expect(details.getByRole('button', { name: 'Share invite link' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});
