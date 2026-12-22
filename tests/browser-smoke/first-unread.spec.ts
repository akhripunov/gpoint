import { expect, test, type Page } from '@playwright/test';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

async function fixture(page: Page, count: number, unread: number, failOlder = 0) {
  await installMiniAppBrowserMocks(page, { chatHistoryAccepted: true, appLanguage: 'en' });
  const rows = Array.from({ length: count }, (_, i) => ({ id: `message_${i}`, role: 'assistant', text: `Message ${i} ${'reading text '.repeat(24)}`, occurredAt: new Date(1700000000000 + i * 1000).toISOString(), incomingReadAt: i < count - unread ? '2026-01-01T00:00:00Z' : null as string | null }));
  const reads: Array<{ ids?: string[]; through?: string }> = [];
  let olderFailures = failOlder;
  await page.route('http://127.0.0.1:5399/messages**', async route => {
    if (route.request().method() === 'OPTIONS') { await route.fallback(); return; }
    const url = new URL(route.request().url()), path = url.pathname;
    const headers = { 'access-control-allow-origin': 'http://127.0.0.1:5389', 'access-control-allow-credentials': 'true' };
    let data: unknown, status = 200;
    if (path === '/messages/unread') { const n = rows.filter(r => r.incomingReadAt === null).length; data = { totalUnread: n, items: n ? [{ creatorId: 'browser-smoke-model-id', unreadCount: n }] : [] }; }
    else if (path === '/messages/creator/browser-smoke-model-id' && route.request().method() === 'GET') {
      const end = url.searchParams.has('cursor') ? Number(url.searchParams.get('cursor')) : rows.length;
      if (url.searchParams.has('cursor') && olderFailures-- > 0) { status = 503; data = { code: 'UNAVAILABLE' }; }
      else { const start = Math.max(0, end - 50); data = { creator: { id: 'browser-smoke-model-id' }, items: rows.slice(start, end), nextCursor: start ? String(start) : null, unreadCount: rows.filter(r => r.incomingReadAt === null).length }; }
    } else if (path.endsWith('/read')) {
      const body = route.request().postDataJSON();
      if (body.messageIds) { reads.push({ ids: body.messageIds }); for (const row of rows) if (body.messageIds.includes(row.id)) row.incomingReadAt = '2026-01-01T00:00:00Z'; data = { acknowledgedMessageIds: body.messageIds }; }
      else { reads.push({ through: body.throughMessageId }); const end = rows.findIndex(r => r.id === body.throughMessageId); for (const row of rows.slice(0, end + 1)) row.incomingReadAt = '2026-01-01T00:00:00Z'; data = { throughMessageId: body.throughMessageId, complete: true, nextCursor: null }; }
    } else { await route.fallback(); return; }
    await route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(data) });
  });
  return { rows, reads };
}

test('opens on first unread and reads only messages actually viewed', async ({ page }) => {
  const { rows, reads } = await fixture(page, 12, 8);
  await page.goto('/messages/models_hub');
  await expect(page.getByText('New messages', { exact: true })).toBeVisible();
  await expect.poll(() => rows[4].incomingReadAt).not.toBeNull();
  expect(rows.at(-1)!.incomingReadAt).toBeNull();
  expect(reads.every(r => !r.through)).toBe(true);
  await page.getByRole('button', { name: 'Jump to latest message' }).click();
  await expect.poll(() => rows.filter(r => r.incomingReadAt === null).length).toBe(0);
  expect(reads.some(r => r.through === rows.at(-1)!.id)).toBe(true);
});

test('finds first unread beyond the initial page and retries failed loading', async ({ page }) => {
  const { rows, reads } = await fixture(page, 130, 100, 1);
  await page.goto('/messages/models_hub');
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  expect(reads).toEqual([]);
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('New messages', { exact: true })).toBeVisible();
  await expect.poll(() => rows[30].incomingReadAt).not.toBeNull();
  expect(rows.at(-1)!.incomingReadAt).toBeNull();
});

test('without unread messages opens at the latest message', async ({ page }) => {
  const { reads } = await fixture(page, 20, 0);
  await page.goto('/messages/models_hub');
  await expect(page.getByText('Message 19', { exact: false })).toBeInViewport();
  await expect(page.getByText('New messages', { exact: true })).toHaveCount(0);
  expect(reads).toEqual([]);
});

test('reopening uses persisted receipts and locates the next unread message', async ({ page }) => {
  const { rows } = await fixture(page, 12, 8);
  await page.goto('/messages/models_hub');
  await expect.poll(() => rows[4].incomingReadAt).not.toBeNull();
  await page.getByRole('button', { name: 'Jump to latest message' }).click();
  await expect.poll(() => rows.filter(r => r.incomingReadAt === null).length).toBe(0);
  rows.push({ ...rows[0], id: 'later_message', text: 'New arrival after reopening', incomingReadAt: null, occurredAt: new Date().toISOString() });
  await page.reload();
  await expect(page.getByText('New messages', { exact: true })).toBeVisible();
  await expect(page.getByText('New arrival after reopening')).toBeInViewport();
  await expect.poll(() => rows.at(-1)!.incomingReadAt).not.toBeNull();
});

test('new arrivals remain unread while reading older messages', async ({ page }) => {
  const { rows } = await fixture(page, 20, 15);
  await page.goto('/messages/models_hub');
  await expect(page.getByText('New messages', { exact: true })).toBeVisible();
  await expect.poll(() => rows[5].incomingReadAt).not.toBeNull();
  rows.push({ ...rows[0], id: 'new_after_boundary', text: 'New arrival above reading position', incomingReadAt: null, occurredAt: new Date().toISOString() });
  await expect(page.getByText('New arrival above reading position')).toBeAttached({ timeout: 8000 });
  expect(rows.at(-1)!.incomingReadAt).toBeNull();
});

for (const [platform, width, height] of [['ios', 390, 844], ['android', 360, 800], ['tdesktop', 1200, 800]] as const) {
  test(`first unread remains accessible in ${platform} viewport`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(platform => {
      const w = window as any;
      w.Telegram = { WebApp: { platform, initDataUnsafe: {}, ready() {} } };
    }, platform);
    const { rows } = await fixture(page, 12, 8);
    await page.goto('/messages/models_hub');
    await expect(page.getByText('New messages', { exact: true })).toBeInViewport();
    await expect.poll(() => rows[4].incomingReadAt).not.toBeNull();
    await page.getByRole('button', { name: 'Jump to latest message' }).click();
    await expect.poll(() => rows.filter(r => r.incomingReadAt === null).length).toBe(0);
  });
}

test('a message arriving after a jump boundary stays unread when the reader scrolls back up', async ({ page }) => {
  const { rows } = await fixture(page, 20, 15);
  let release = () => {};
  let held = false;
  await page.route('http://127.0.0.1:5399/messages/creator/*/read', async route => {
    if (!route.request().postDataJSON()?.throughMessageId) { await route.fallback(); return; }
    held = true;
    await new Promise<void>(resolve => { release = resolve; });
    await route.fallback();
  });
  await page.goto('/messages/models_hub');
  await expect(page.getByText('New messages', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Jump to latest message' }).click();
  await expect.poll(() => held).toBe(true);
  await page.locator('.chat-history').evaluate(el => { el.scrollTop = 0; });
  rows.push({ ...rows[0], id: 'later_than_jump', text: 'Later than jump', incomingReadAt: null, occurredAt: new Date().toISOString() });
  release();
  await expect.poll(() => rows[19].incomingReadAt).not.toBeNull();
  await expect(page.getByText('Later than jump')).toBeAttached({ timeout: 8000 });
  expect(rows[20].incomingReadAt).toBeNull();
});
