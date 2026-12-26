import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

const output = process.env.USER_REFERRAL_SCREENSHOT_DIR ?? 'test-results/browser-smoke/user-referral-stage-b';
test('server-backed Premium and referral states, copy and navigation', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  let status = 'FREE_TRIAL';
  await page.route('http://127.0.0.1:5399/me/access', route => route.fulfill({ json: {
    status, enforcementEnabled: true, serverNow: '2026-12-01T00:00:00Z',
    expiresAt: status === 'EXPIRED' ? null : '2026-12-04T00:00:00Z',
    remainingFreeSeconds: status === 'EXPIRED' ? 0 : 259200, intervalSeconds: 259200,
  }}));
  await page.route('http://127.0.0.1:5399/me/referrals', route => route.fulfill({ json: {
    available: true, contractVersion: 'user-referral-v1', link: 'https://t.me/gpoint_test_bot?startapp=ref_abcdefghijklmnopqrstuv',
    invited: 2, active: 1, earnedSeconds: 259200, freeSeconds: 345600, pending: 1, lastRewardId: 'test-reward-1',
  }}));
  await page.route('http://127.0.0.1:5399/me/referrals/history', route => route.fulfill({ json: {
    available: true, items: [{ key: 'test-1', label: 'Friend', joinedAt: '2026-12-01T00:00:00Z', status: 'REWARDED', rewardedAt: '2026-12-02T00:00:00Z', rewardSeconds: 259200 }], nextCursor: null,
  }}));
  await mkdir(output, { recursive: true });
  await page.goto('/');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await expect(page.getByRole('region', { name: 'GPoint Premium' })).toHaveAttribute('data-premium-state', 'free-trial');
  await page.screenshot({ path: join(output, 'premium-free-trial.png'), fullPage: true });
  await page.getByRole('button', { name: 'Invite friends' }).click();
  await expect(page.getByText('t.me/gpoint_test_bot?startapp=ref_abcdefghijklmnopqrstuv')).toBeVisible();
  await expect(page.getByText('Reward added', { exact: true })).toBeVisible();
  await page.screenshot({ path: join(output, 'invite-friends.png') });
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByText('Link copied')).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByText('MY PROFILE', { exact: true })).toBeVisible();
});

test('expired access keeps chat history and draft when access is restored', async ({ page }) => {
  await installMiniAppBrowserMocks(page, { existingHistory: true, chatHistoryAccepted: true });
  let expired = false;
  await page.route('http://127.0.0.1:5399/me/access', route => route.fulfill({ json: {
    status: expired ? 'EXPIRED' : 'BONUS_ACTIVE', enforcementEnabled: true,
    serverNow: '2026-12-01T00:00:00Z', expiresAt: expired ? null : '2026-12-04T00:00:00Z',
  }}));
  await page.goto('/messages/models_hub');
  const composer = page.getByRole('textbox', { name: 'Message' });
  await expect(composer).toBeVisible();
  await composer.fill('Draft survives expiry');
  expired = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByRole('heading', { name: 'Keep chatting' })).toBeVisible();
  await expect(composer).toBeHidden();
  expired = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(composer).toBeVisible();
  await expect(composer).toHaveValue('Draft survives expiry');
});
