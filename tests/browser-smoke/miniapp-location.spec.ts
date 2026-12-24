import { expect, test } from '@playwright/test';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

test('primary tabs remain in the Mini App after reload and back', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  await page.goto('/miniapp?gpointView=for-you');
  const nav = page.getByRole('navigation', { name: 'Primary navigation' });
  for (const [label, view] of [['Reels', 'reels'], ['Explore', 'explore'], ['Profile', 'account'], ['For You', 'for-you']] as const) {
    await nav.getByRole('button', { name: label }).click();
    await expect(page).toHaveURL(new RegExp('/miniapp\\?gpointView=' + view + '$'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(nav.getByRole('button', { name: label })).toBeVisible();
    await expect(page).toHaveURL(new RegExp('/miniapp\\?gpointView=' + view + '$'));
    if (view === 'reels') await expect(page.locator('.app-shell')).toHaveClass(/reels-screen/);
    if (view === 'account') await expect(page.locator('.app-shell')).toHaveClass(/profile-screen/);
  }
  await nav.getByRole('button', { name: 'Messages' }).click();
  await page.goBack();
  await expect(page).toHaveURL(/\/miniapp\?gpointView=for-you$/);
  await expect(nav).toBeVisible();
});

test('a linked post reloads inside the Mini App shell', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  await page.route('**/feed/post-fixture', route => route.fulfill({ json: {
    id: 'post-fixture', type: 'IMAGE', caption: 'Fixture post', media: [],
    creator: { id: 'browser-smoke-model-id', slug: 'models_hub', displayName: 'Models Hub' },
    likedByMe: false, likesCount: 0, following: false,
  } }));
  await page.goto('/miniapp?gpointLaunch=post_post-fixture');
  await expect(page.getByText('Fixture post')).toBeVisible();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Fixture post')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
});
