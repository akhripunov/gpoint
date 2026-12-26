import { test, expect, type Page } from './test';

const profile = {
  id: 'synthetic-profile-owner',
  displayName: 'Alexandria-Montgomery-Fitzgerald-Baden',
  username: 'alexandria-montgomery-fitzgerald',
  initials: 'AM',
  avatarColor: 2,
};

async function mockProfileAndStars(page: Page, starsReply: (url: URL) => unknown | Promise<unknown>) {
  await page.route((url) => url.port === '3013', async (route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.pathname === '/auth/browser') {
      await route.fulfill({ status: 201, json: { accessToken: 'synthetic-session' } });
      return;
    }
    if (requestUrl.pathname === '/me') {
      await route.fulfill({ status: 200, json: profile });
      return;
    }
    if (requestUrl.pathname === '/me/stars/transactions') {
      const result = await starsReply(requestUrl) as { __httpStatus?: number; body?: unknown } | unknown;
      if (result && typeof result === 'object' && '__httpStatus' in result) {
        const response = result as { __httpStatus: number; body: unknown };
        await route.fulfill({ status: response.__httpStatus, json: response.body });
        return;
      }
      await route.fulfill({ status: 200, json: result });
      return;
    }
    if (requestUrl.pathname === '/messages/unread') {
      await route.fulfill({ status: 200, json: { totalUnread: 0, items: [] } });
      return;
    }
    if (requestUrl.pathname === '/app-age/state') {
      await route.fulfill({ status: 200, json: { required: false, eligible: true, status: 'verified', method: 'e2e', assertedAt: null, expiresAt: null, selfAttestationAllowed: false } });
      return;
    }
    await route.fulfill({ status: 200, json: { items: [], nextCursor: null } });
  });
}

test('Profile identity fits narrow screens, keeps edit target reachable, and preserves full edit values', async ({ page }, testInfo) => {
  await mockProfileAndStars(page, () => ({ paymentsEnabled: false, unit: 'XTR', items: [], nextCursor: null }));
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await expect(page.getByText('MY PROFILE', { exact: true })).toBeVisible();

  for (const width of [320, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.locator('.profile-edit-button')).toBeVisible();
    const geometry = await page.evaluate(() => {
      const identity = document.querySelector('.profile-name-block h1')!;
      const username = document.querySelector('.profile-name-block .handle')!;
      const edit = document.querySelector<HTMLButtonElement>('.profile-edit-button')!;
      const avatar = document.querySelector('.profile-avatar')!;
      const rect = (element: Element) => {
        const { x, y, width: w, height: h } = element.getBoundingClientRect();
        return { x, y, width: w, height: h, right: x + w, bottom: y + h };
      };
      const nameRect = rect(identity);
      const lineHeight = Number.parseFloat(getComputedStyle(identity).lineHeight);
      return {
        viewportWidth: window.innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        nameLines: Math.ceil(nameRect.height / lineHeight),
        usernameOverflow: username.scrollWidth > username.clientWidth,
        usernameTextOverflow: getComputedStyle(username).textOverflow,
        edit: rect(edit),
        avatar: rect(avatar),
        name: nameRect,
      };
    });
    expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.viewportWidth);
    expect(geometry.nameLines).toBeLessThanOrEqual(2);
    expect(geometry.edit.width).toBeGreaterThanOrEqual(44);
    expect(geometry.edit.height).toBeGreaterThanOrEqual(44);
    expect(geometry.name.right).toBeLessThanOrEqual(geometry.edit.x + 1);
    expect(geometry.avatar.right).toBeLessThanOrEqual(geometry.name.x + 1);
    expect(geometry.usernameTextOverflow).toBe('ellipsis');
    if (width === 320) expect(geometry.usernameOverflow).toBe(true);
    const layout = await page.evaluate(() => {
      const content = document.querySelector<HTMLElement>('.profile-screen main.page')!;
      const nav = document.querySelector<HTMLElement>('.gpoint-bottom-nav')!;
      const contentRect = content.getBoundingClientRect();
      const navRect = nav.getBoundingClientRect();
      return { contentBottom: contentRect.bottom, navigationTop: navRect.top, contentScrolls: content.scrollHeight > content.clientHeight };
    });
    expect(layout.contentBottom).toBeLessThanOrEqual(layout.navigationTop);
    expect(layout.contentScrolls).toBe(true);
    await page.locator('.profile-screen main.page').evaluate((element) => element.scrollTo(0, element.scrollHeight));
    const creatorToolsBottom = await page.locator('.profile-recommendations').evaluate((element) => element.getBoundingClientRect().bottom);
    const navigationTop = await page.locator('.gpoint-bottom-nav').evaluate((element) => element.getBoundingClientRect().top);
    expect(creatorToolsBottom).toBeLessThanOrEqual(navigationTop);
    if (width === 390) await page.screenshot({ path: testInfo.outputPath('profile-390-scrolled.png'), fullPage: false });
    await page.locator('.profile-screen main.page').evaluate((element) => element.scrollTo(0, 0));
    await page.screenshot({ path: testInfo.outputPath(`profile-${width}.png`), fullPage: false });
  }

  const rows = await page.locator('.profile-settings .profile-setting-row strong').allTextContents();
  expect(rows).toEqual(['Payment history', 'Invite friends', 'App language', 'Settings', 'Support', 'News & Updates']);
  await expect(page.getByRole('region', { name: 'GPoint Premium' })).toBeVisible();
  await expect(page.getByText('My Subscription', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit Profile' }).click();
  await expect(page.getByLabel('Display name')).toHaveValue(profile.displayName);
  await expect(page.getByLabel('Username')).toHaveValue(profile.username);
});

test('Stars activity shows confirmed purchase and refund entries with pagination', async ({ page }, testInfo) => {
  await mockProfileAndStars(page, (url) => url.searchParams.has('cursor')
    ? { paymentsEnabled: false, unit: 'XTR', items: [{ id: 'stars-refund', type: 'refund', amountStars: 3, status: 'refunded', occurredAt: '2026-12-03T10:00:00.000Z', description: null }], nextCursor: null }
    : { paymentsEnabled: false, unit: 'XTR', items: [{ id: 'stars-purchase', type: 'purchase', amountStars: -3, status: 'paid', occurredAt: '2026-12-02T10:00:00.000Z', description: null }], nextCursor: 'next-page' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('button', { name: /Payment history/ }).click();
  await expect(page.getByRole('heading', { name: 'Payment history' })).toBeVisible();
  await expect(page.getByText('Telegram Stars payments are currently unavailable.')).toBeVisible();
  await expect(page.getByText('−3 Stars')).toBeVisible();
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(page.getByText('+3 Stars')).toBeVisible();
  await expect(page.getByText('Refunded')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back to profile' })).toBeVisible();
  const layout = await page.evaluate(() => {
    const content = document.querySelector<HTMLElement>('.stars-activity-screen main.page')!;
    const nav = document.querySelector<HTMLElement>('.gpoint-bottom-nav')!;
    return { contentBottom: content.getBoundingClientRect().bottom, navigationTop: nav.getBoundingClientRect().top };
  });
  expect(layout.contentBottom).toBeLessThanOrEqual(layout.navigationTop);
  await page.screenshot({ path: testInfo.outputPath('stars-activity.png'), fullPage: false });
});

test('Stars activity provides an explicit empty state when payments are unavailable', async ({ page }, testInfo) => {
  await mockProfileAndStars(page, () => ({ paymentsEnabled: false, unit: 'XTR', items: [], nextCursor: null }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('button', { name: /Payment history/ }).click();
  await expect(page.getByText('Telegram Stars payments are currently unavailable.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No transactions yet' })).toBeVisible();
  await expect(page.getByText('Your Stars activity in GPoint will appear here.')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('stars-empty.png'), fullPage: false });
});

test('Stars activity exposes loading and retry states', async ({ page }) => {
  let attempts = 0;
  await mockProfileAndStars(page, async () => {
    attempts += 1;
    if (attempts === 1) {
      await new Promise((resolve) => setTimeout(resolve, 350));
      return { __httpStatus: 503, body: { code: 'TEMPORARY_FAILURE' } };
    }
    if (attempts <= 4) return { __httpStatus: 503, body: { code: 'TEMPORARY_FAILURE' } };
    return { paymentsEnabled: false, unit: 'XTR', items: [], nextCursor: null };
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('button', { name: /Payment history/ }).click();
  await expect(page.getByText('Loading activity…')).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('We couldn’t load your Stars activity.', { timeout: 15000 });
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('heading', { name: 'No transactions yet' })).toBeVisible();
});
