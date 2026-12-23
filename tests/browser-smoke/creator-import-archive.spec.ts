import { expect, test } from '@playwright/test';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

test('removing a failed import refreshes the list and counts and preserves published content', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  let archived = false, fail = true;
  await page.route('http://127.0.0.1:5399/creator/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/creator/me') return route.fulfill({ json: { creator: { id: 'c', displayName: 'Maya', slug: 'maya', status: 'APPROVED' }, creatorRegistered: true } });
    if (path === '/creator/me/imported-content/jobs/job-failed/archive') {
      if (fail) return route.fulfill({ status: 503, json: { message: 'unavailable' } });
      archived = true; return route.fulfill({ json: { status: 'ARCHIVED' } });
    }
    if (path === '/creator/me/imported-content') {
      const base = { type: 'POST', publishedAt: '2026-12-23T12:00:00Z', telegramUrl: null, media: [] };
      return route.fulfill({ json: { stats: { totalImported: 1, posts: 1, reels: 0, attention: archived ? 0 : 1, processing: 0 },
        items: [{ ...base, id: 'p:published', postId: 'published', status: 'PUBLISHED', caption: 'Published post' },
          ...archived ? [] : [{ ...base, id: 'j:failed', postId: null, dismissJobId: 'job-failed', status: 'REVIEW', caption: 'Failed import' }]], nextCursor: null } });
    }
    return route.fallback();
  });
  await page.goto('/creator/dashboard');
  await page.getByRole('region', { name: 'Creator Dashboard' }).getByRole('tab', { name: 'Content' }).click();
  const attention = page.locator('.imported-content-stat').filter({ hasText: 'Needs attention' });
  await expect(attention.locator('strong')).toHaveText('1');
  const failed = page.locator('.imported-content-card').filter({ hasText: 'Failed import' });
  await failed.getByRole('button', { name: 'Content actions' }).click();
  await page.getByRole('menuitem', { name: 'Remove from list' }).click();
  await expect(page.getByRole('alert')).toContainText('Could not remove this import');
  fail = false;
  await failed.getByRole('button', { name: 'Content actions' }).click();
  await page.getByRole('menuitem', { name: 'Remove from list' }).click();
  await expect(failed).toHaveCount(0);
  await expect(attention.locator('strong')).toHaveText('0');
  await expect(page.getByText('Published post')).toBeVisible();
  await page.locator('.imported-content-card').filter({ hasText: 'Published post' }).getByRole('button', { name: 'Content actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Remove from list' })).toHaveCount(0);
});
