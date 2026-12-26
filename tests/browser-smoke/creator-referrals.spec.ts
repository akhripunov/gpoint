import { expect, test } from '@playwright/test';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

const cors = { 'access-control-allow-origin': 'http://127.0.0.1:5389', 'access-control-allow-credentials': 'true',
  'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' };

test('creator referral details show server data and copy the invitation', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const creator = { id: 'fixture', displayName: 'Models Hub', slug: 'models_hub', bio: '', status: 'APPROVED' };
  const link = 'https://t.me/gpoint_test_bot?startapp=mref_abcdefghijklmnopqrstuv';
  let historyRequests = 0;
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
        creators: [{ id: 'other', displayName: 'Referred creator' }], historyNextCursor: 'page-2',
        history: Array.from({ length: 50 }, (_, i) => ({ id: 'credit-' + i, amountNanoStars: '4000000000', createdAt: '2026-12-24T00:00:00Z' })) }
      : path === '/creator/me/referrals/history' ? { items: [{ id: 'last-credit', amountNanoStars: '-1000000000', createdAt: '2026-12-23T00:00:00Z' }], nextCursor: null } : undefined;
    if (path === '/creator/me/referrals/history' && historyRequests++ === 0) return route.fulfill({ status: 503, headers: cors, json: { error: 'temporary' } });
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
  const history = details.getByRole('region', { name: 'Earnings history' });
  await expect(history.locator('.creator-conversation-history-empty')).toHaveCount(50);
  await history.getByRole('button', { name: 'Load more' }).click();
  await expect(history.getByRole('alert')).toBeVisible();
  await history.getByRole('button', { name: 'Retry' }).click();
  await expect(history.locator('.creator-conversation-history-empty')).toHaveCount(51);
  await expect(history.getByRole('button', { name: 'Load more' })).toHaveCount(0);
  for (const width of [360, 390, 393, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(details.getByText('Your invite link')).toBeVisible();
    await expect(details.getByRole('button', { name: 'Share invite link' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});
