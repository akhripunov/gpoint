import { test, expect } from './test';

for (const width of [320, 360, 390, 393, 430]) {
  test('Premium card fits ' + width + 'px and opens information', async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route('**/me/access', route => route.fulfill({ json: { status: 'UNAVAILABLE', enforcementEnabled: false, serverNow: new Date().toISOString() } }));
    await page.goto('/?e2eUserId=991234567');
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    const card = page.getByRole('region', { name: 'GPoint Premium' });
    await expect(card).toBeVisible();
    await expect(card.getByText('Status unavailable')).toHaveCount(0);
    const box = await card.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await card.getByRole('button', { name: 'Explore plans' }).click();
    await expect(card.getByText(/All plans include AI conversations/)).toBeVisible();
    await card.getByRole('button', { name: 'Invite a friend' }).click();
    await expect(page.getByRole('heading', { name: 'Invite friends' })).toBeVisible();
  });
}

for (const state of ['loading', 'error', 'SUBSCRIPTION_ACTIVE', 'EXPIRED', 'FREE_TRIAL']) {
  test('Premium state ' + state, async ({ page }) => {
    await page.route('**/me/access', async route => {
      if (state === 'loading') return;
      if (state === 'error') return route.fulfill({ status: 503, json: {} });
      return route.fulfill({ json: { status: state, subscriptionStatus: state === 'SUBSCRIPTION_ACTIVE' ? 'ACTIVE' : 'INACTIVE', serverNow: '2026-12-16T12:00:00Z' } });
    });
    await page.goto('/?e2eUserId=991234567');
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    const card = page.getByRole('region', { name: 'GPoint Premium' });
    if (state === 'loading') await expect(card.getByRole('status', { name: 'Loading Premium' })).toBeVisible();
    else {
      await expect(card.getByRole('button', { name: 'Explore plans' })).toBeVisible();
      if (state === 'error') await expect(card.getByRole('button', { name: 'Refresh status' })).toBeVisible();
      if (state === 'SUBSCRIPTION_ACTIVE') await expect(card.getByText('Active', { exact: true })).toBeVisible();
      if (state === 'EXPIRED') await expect(card.getByText('Your free access has ended.')).toBeVisible();
    }
  });
}
