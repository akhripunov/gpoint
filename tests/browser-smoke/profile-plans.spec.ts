import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

const cors = { 'access-control-allow-origin': 'http://127.0.0.1:5389', 'access-control-allow-credentials': 'true' };

for (const tier of ['free', 'plus', 'premium', 'expired'] as const) {
  test('profile plans: ' + tier, async ({ page }) => {
    await installMiniAppBrowserMocks(page, { appLanguage: 'en' });
    const paid = tier === 'plus' || tier === 'premium';
    const limit = tier === 'premium' ? 100 : 50;
    await page.route('http://127.0.0.1:5399/me/access', route => route.fulfill({ headers: cors, json: {
      status: paid ? 'SUBSCRIPTION_ACTIVE' : tier === 'expired' ? 'EXPIRED' : 'FREE_TRIAL',
      enforcementEnabled: true, serverNow: '2026-12-01T00:00:00Z', expiresAt: tier === 'expired' ? null : '2026-12-04T00:00:00Z',
      points: { tier: tier === 'expired' ? 'free' : tier, dailyLimit: limit, dailyRemaining: tier === 'expired' ? 0 : limit,
        extraRemaining: 0, remaining: tier === 'expired' ? 0 : limit, resetsAt: '2026-12-02T00:00:00Z' }
    }}));
    await page.route('http://127.0.0.1:5399/premium/state', route => route.fulfill({ headers: cors, json: {
      status: paid ? 'ACTIVE' : 'NONE', planVersion: tier === 'premium' ? 'gpoint-premium-monthly-v1' : 'premium-monthly-v1',
      priceStars: 499, subscriptionPriceStars: paid ? (tier === 'premium' ? 999 : 499) : null,
      purchaseAvailable: !paid, renewalStatus: paid ? 'ON' : 'UNKNOWN', expiresAt: paid ? '2026-12-31T00:00:00Z' : null,
      freeDailyPoints: 50, plans: [
        { id: 'premium-monthly-v1', name: 'Plus', priceStars: 499, dailyPoints: 50, purchaseAvailable: !paid },
        { id: 'gpoint-premium-monthly-v1', name: 'Premium', priceStars: 999, dailyPoints: 100, purchaseAvailable: !paid }
      ]
    }}));
    await page.goto('/');
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    await page.getByRole('button', { name: 'Explore plans' }).click();
    const card = page.locator('.profile-premium-card');
    const plans = card.locator('.premium-plan-option');
    await expect(plans).toHaveCount(tier === 'free' ? 3 : 2);
    await expect(card.getByRole('button', { name: 'Hide plans' })).toHaveAttribute('aria-expanded', 'true');
    await expect(card.locator('.premium-explore-button svg')).toHaveClass(/is-expanded/);
    await expect(card.locator('.premium-plan-free')).toHaveCount(tier === 'free' ? 1 : 0);
    const current = card.locator('.premium-plan-option.is-current');
    await expect(current).toHaveCount(tier === 'expired' ? 0 : 1);
    if (tier !== 'expired') {
      await expect(current.getByText('Current plan')).toBeVisible();
      await expect(current.getByRole('button')).toHaveCount(0);
    }
    if (process.env.GPOINT_PLAN_SCREENSHOT_DIR && tier !== 'expired') {
      const dir = process.env.GPOINT_PLAN_SCREENSHOT_DIR;
      await mkdir(dir, { recursive: true });
      await card.screenshot({ path: join(dir, 'gpoint-plans-' + tier + '.png'), animations: 'disabled' });
    }
    if (tier === 'plus') {
      await card.getByRole('button', { name: 'Upgrade' }).click();
      await expect(card.getByRole('status')).toContainText('cancel renewal');
    }
    await card.getByRole('button', { name: 'Hide plans' }).click();
    await expect(card.getByRole('button', { name: 'Explore plans' })).toHaveAttribute('aria-expanded', 'false');
    await expect(plans).toHaveCount(0);
  });
}
