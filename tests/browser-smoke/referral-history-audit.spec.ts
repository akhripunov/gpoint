import { expect, test } from '@playwright/test';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

test('referral history pages, statuses, empty and unavailable link', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  const statuses = ['PENDING', 'QUALIFYING', 'REWARDED', 'REWARD_PENDING', 'UNDER_REVIEW'];
  let unavailable = false;
  let empty = false;
  await page.route('http://127.0.0.1:5399/me/referrals', route => route.fulfill({ json: {
    available: true, link: unavailable ? null : 'https://t.me/gpoint_test_bot?startapp=ref_abcdefghijklmnopqrstuv',
    invited: 25, active: 3, earnedSeconds: 259200, freeSeconds: 259200, pending: 0
  } }));
  await page.route('http://127.0.0.1:5399/me/referrals/history**', route => {
    if (empty) return route.fulfill({ json: { available: true, items: [], nextCursor: null } });
    const cursor = new URL(route.request().url()).searchParams.get('cursor');
    const start = cursor ? 20 : 0, end = cursor ? 25 : 20;
    return route.fulfill({ json: { available: true, nextCursor: cursor ? null : 'page-2',
      items: Array.from({ length: end-start }, (_, n) => ({ key: `ref-${start+n}`, label: 'Friend',
        joinedAt: '2026-12-01T00:00:00Z', status: statuses[(start+n)%5],
        rewardedAt: (start+n)%5 === 2 ? '2026-12-02T00:00:00Z' : null, rewardSeconds: null })) } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('button', { name: 'Invite friends' }).click();
  const history = page.getByRole('region', { name: 'Referral history' });
  await expect(history.locator('article')).toHaveCount(20);
  await history.getByRole('button', { name: 'Load more' }).click();
  await expect(history.locator('article')).toHaveCount(25);
  await expect(history.getByRole('button', { name: 'Load more' })).toHaveCount(0);
  await expect(history.getByText('Reward added').first()).toBeVisible();
  unavailable = true;
  await page.reload();
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('button', { name: 'Invite friends' }).click();
  await expect(page.getByRole('button', { name: 'Copy link' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Share invite link' })).toBeDisabled();
  empty = true;
  await page.reload();
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('button', { name: 'Invite friends' }).click();
  await expect(page.getByText('No referrals yet.')).toBeVisible();
});
