import { expect, test } from '@playwright/test';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('reels show posters and request video only as each card becomes visible', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  const cors = { 'access-control-allow-origin': 'http://127.0.0.1:5389', 'access-control-allow-credentials': 'true' };
  const creator = { id: 'creator', slug: 'fixture', displayName: 'Fixture', avatarUrl: null };
  await page.route('http://127.0.0.1:5399/reels', route => route.request().method() === 'OPTIONS'
    ? route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-headers': 'authorization,content-type' } })
    : route.fulfill({ headers: cors, json: { items: ['one', 'two', 'three'].map(id => ({ id, creator,
      media: [{ id, kind: 'VIDEO', readUrl: '/media/assets/' + id, posterUrl: '/media/assets/' + id + '?variant=thumbnail' }] })), nextCursor: null } }));
  await page.route('**/media/assets/*', route => route.request().url().includes('variant=thumbnail')
    ? route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>' })
    : route.fulfill({ contentType: 'video/webm', path: 'tests/browser-smoke/fixtures/profile-preview.webm' }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Reels', exact: true }).click();
  const viewer = page.locator('.reels-screen .reels');
  const videos = viewer.locator('video');
  await expect(videos).toHaveCount(3);
  await expect(videos.nth(0)).toHaveAttribute('poster', /one\?variant=thumbnail/);
  await expect(videos.nth(0)).toHaveAttribute('src', /\/one$/);
  await expect(videos.nth(1)).not.toHaveAttribute('src', /.+/);
  await expect(videos.nth(2)).not.toHaveAttribute('src', /.+/);
  await viewer.evaluate(el => { el.scrollTop = el.clientHeight; });
  await expect(videos.nth(1)).toHaveAttribute('src', /\/two$/);
  await expect(videos.nth(2)).not.toHaveAttribute('src', /.+/);
});
