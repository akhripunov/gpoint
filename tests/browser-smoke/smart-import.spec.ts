import { test, expect } from '@playwright/test';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

test('admin reviews local preflight before approval', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  let approved = false;
  await page.route('http://127.0.0.1:5199/internal/smart-import/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const headers = { 'access-control-allow-origin': 'http://127.0.0.1:5189', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'authorization,content-type' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (path.endsWith('/preflight')) return route.fulfill({ headers, json: approved ? [] : [{ id: 'job1', messageId: 7, caption: 'Hello', video: false }] });
    if (path.endsWith('/media')) return route.fulfill({ headers, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="gray"/></svg>' });
    if (path.endsWith('/APPROVE')) { approved = true; return route.fulfill({ headers, json: { status: 'QUEUED' } }); }
    return route.fulfill({ headers, json: [] });
  });
  await page.route('http://127.0.0.1:5199/admin/**', route => route.fulfill({ headers: { 'access-control-allow-origin': 'http://127.0.0.1:5189' }, json: [] }));
  await page.goto('/admin');
  await page.getByRole('button', { name: 'Content', exact: true }).click();
  await page.getByRole('button', { name: 'Manual review' }).click();
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
  await page.getByRole('textbox', { name: 'Moderation reason' }).fill('Fixture reviewed');
  for (const label of ['Rights confirmed','Consent confirmed','Age verified','Privacy confirmed','Entire media reviewed']) await page.getByLabel(label).check();
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.getByText('Import preflight')).toHaveCount(0);
  expect(approved).toBe(true);
});
