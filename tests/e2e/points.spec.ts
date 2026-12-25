import { expect, test } from '@playwright/test';

for (const tier of ['free', 'plus', 'premium'] as const) {
  test('Points balance and exhausted ' + tier + ' chat', async ({ page }) => {
    await page.route('https://telegram.org/js/telegram-web-app.js', route => route.abort());
    const apiOrigin = new URL(process.env.GPOINT_E2E_API_URL ?? 'http://127.0.0.1:3013').origin;
    await page.route(url => url.pathname.startsWith('/api/') || url.origin === apiOrigin, async route => {
      const path = new URL(route.request().url()).pathname.replace(/^\/api/, '');
      const responses: Record<string, unknown> = {
        '/auth/browser': { accessToken: 'test-token' },
        '/me': { id: 'test-user', displayName: 'Test User', appLanguage: 'en' },
        '/app-age/state': { required: false, selfAttestationAllowed: false },
        '/creators/kristina': { id: 'creator-test', slug: 'kristina', displayName: 'Kristina', tags: [], posts: [], following: false },
        '/messages/state': { enabled: true },
        '/messages/creator/creator-test': { items: [], nextCursor: null },
        '/messages/unread': { items: [], totalUnread: 0 },
        '/me/access': { status: tier === 'plus' ? 'SUBSCRIPTION_ACTIVE' : 'FREE_TRIAL', enforcementEnabled: true,
          serverNow: '2026-12-25T12:00:00.000Z',
          points: { tier, dailyLimit: tier === 'premium' ? 100 : 50, dailyRemaining: 0, extraRemaining: 0,
            remaining: 0, resetsAt: '2026-12-26T00:00:00.000Z' } },
      };
      await route.fulfill({ headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
        'access-control-allow-methods': 'GET, POST, OPTIONS' }, json: responses[path] ?? { items: [], posts: [] } });
    });
    await page.goto('/model/kristina');
    await page.getByRole('button', { name: 'Message Kristina' }).click();
    await expect(page.getByText('Points: 0 pts · ' + (tier === 'premium' ? 'Premium' : tier === 'plus' ? 'Plus' : 'Free'))).toBeVisible();
    await expect(page.getByRole('region', { name: 'Points limit reached' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Invite a friend' })).toHaveCount(tier === 'free' ? 1 : 0);
    await expect(page.getByRole('button', { name: 'Send message' })).toBeDisabled();
  });
}

test('Profile shows separate daily and additional Points', async ({ page }) => {
  await page.route('**/app-age/state', route => route.fulfill({ json: { required: false, selfAttestationAllowed: false } }));
  await page.route('https://telegram.org/js/telegram-web-app.js', route => route.abort());
  await page.route('**/me/access', route => route.fulfill({ json: {
    status: 'FREE_TRIAL', enforcementEnabled: true, serverNow: '2026-12-25T12:00:00.000Z',
    points: { tier: 'free', dailyLimit: 50, dailyRemaining: 3, extraRemaining: 4, remaining: 7,
      resetsAt: '2026-12-26T00:00:00.000Z' },
  } }));
  await page.goto('/?e2eUserId=991234567');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  const card = page.getByRole('region', { name: 'GPoint Premium' });
  await expect(card.getByText('Points: 7 pts · Free')).toBeVisible();
  await expect(card.getByText('Daily Points: 3/50 pts')).toBeVisible();
  await expect(card.getByText('Additional Points: 4 pts')).toBeVisible();
});
