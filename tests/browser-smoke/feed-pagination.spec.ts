import { test, expect } from '@playwright/test';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

const creator = { id: 'creator', slug: 'example', displayName: 'Example', bio: null, avatarUrl: null };
const post = (id: number) => ({ id: `post-${id}`, type: 'IMAGE', isReel: false, caption: `Post ${id}`,
  publishedAt: '2026-12-01T00:00:00Z', creator, likedByMe: false, likesCount: 0, commentsCount: 0,
  media: [{ id: `image-${id}`, kind: 'IMAGE', width: 960, height: 1280, readUrl: '/media/assets/fixture-post-01' }] });

for (const mode of ['For You', 'Following'] as const) {
  test(`Mini App ${mode} loads the next page on scroll`, async ({ page }) => {
    await installMiniAppBrowserMocks(page);
    const calls: string[] = [];
    await page.route(`**/feed/${mode === 'For You' ? 'for-you' : 'following'}*`, async route => {
      const cors = { 'access-control-allow-origin': 'http://127.0.0.1:5389', 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'authorization,content-type' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const cursor = new URL(route.request().url()).searchParams.get('cursor');
      calls.push(cursor ?? 'first');
      return route.fulfill({ headers: cors, json: cursor
        ? { items: [post(12), post(13)], nextCursor: null }
        : { items: Array.from({ length: 12 }, (_, i) => post(i + 1)), nextCursor: 'page-2' } });
    });
    await page.goto('/');
    if (mode === 'Following') await page.getByRole('tab', { name: 'Following' }).click();
    const cards = page.locator('.feed .post-card-v2');
    await expect(cards).toHaveCount(12);
    await page.locator('.feed-load-more').scrollIntoViewIfNeeded();
    await expect(cards).toHaveCount(13);
    expect(calls).toEqual(['first', 'page-2']);
  });
}

test('website Feed loads older posts on scroll and keeps a retry after failure', async ({ page }) => {
  const initial = { kind: 'feed', id: null, lang: 'en', loginEnabled: false, analyticsContainerId: null,
    items: Array.from({ length: 12 }, (_, i) => post(i + 1)), nextCursor: 'page-2' };
  await page.route('**/web-feed-pagination', route => route.fulfill({ contentType: 'text/html', body:
    `<html><body><div id="showcase"></div><script id="showcase-data" type="application/json">${JSON.stringify(initial)}</script><script type="module">import Refresh from '/@react-refresh';Refresh.injectIntoGlobalHook(window);window.__vite_plugin_react_preamble_installed__=true;window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;import('/src/web-entry.tsx');</script></body></html>` }));
  let calls = 0;
  await page.route('**/api/showcase/data?*', route => {
    expect(new URL(route.request().url()).searchParams.get('cursor')).toBe('page-2');
    calls++;
    return calls === 1 ? route.fulfill({ status: 503 }) : route.fulfill({ json: { ...initial, items: [post(12), post(13)], nextCursor: null } });
  });
  await page.goto('/web-feed-pagination');
  await page.locator('.feed-load-more').scrollIntoViewIfNeeded();
  await expect(page.getByRole('alert')).toHaveText('Could not load more');
  await page.locator('.feed-load-more').click();
  await expect(page.locator('.showcase-feed .post-card')).toHaveCount(13);
  expect(calls).toBe(2);
});
