import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

const creatorId = 'browser-smoke-model-id';
const userMessage = { id: 'preview-user-1', clientMessageId: '00000000-0000-4000-8000-000000000001', role: 'user', text: 'What do you like about rainy days?', occurredAt: '2026-12-11T10:00:00.000Z' };
const assistantMessage = { id: 'preview-assistant-1', role: 'assistant', text: 'I like how they make a quiet afternoon feel cozy.', occurredAt: '2026-12-11T10:00:03.000Z' };

test('My AI preview opens, sends, resets and keeps the mobile viewport clear', async ({ page }) => {
  const { errors } = await installMiniAppBrowserMocks(page);
  let generation = 1;
  let genomeReads = 0;
  let messages: typeof userMessage[] | Array<typeof userMessage | typeof assistantMessage> = [];
  let sentMessageId = 0;
  await page.route('http://127.0.0.1:5399/creator/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/creator/me') {
      await route.fulfill({ json: { creator: { id: creatorId, displayName: 'Maya', slug: 'maya', bio: '', status: 'APPROVED' }, creatorRegistered: true, vip: null } });
    } else if (url.pathname === '/creator/me/dashboard') {
      await route.fulfill({ json: { creator: { id: creatorId, displayName: 'Maya', slug: 'maya', status: 'APPROVED' }, channel: { status: 'CONNECTED' }, stats: null, importedPosts: [] } });
    } else if (url.pathname === '/creator/me/telegram-channel') {
      await route.fulfill({ json: { id: 'fixture-channel', status: 'CONNECTED' } });
    } else if (url.pathname === '/creator/me/posts') {
      await route.fulfill({ json: { items: [], nextCursor: null } });
    } else if (url.pathname === '/creator/me/analytics') {
      await route.fulfill({ json: { profileViews: 0, followers: 0, postViews: 0, reelViews: 0 } });
    } else if (url.pathname === '/creator/me/personas') {
      await route.fulfill({ json: { items: [{ id: creatorId, displayName: 'Maya', slug: 'maya', status: 'APPROVED', isTestPersona: false, telegramConnected: true, provisioned: true }] } });
    } else if (url.pathname === '/creator/me/persona-genome' && route.request().method() === 'GET') {
      genomeReads += 1;
      await route.fulfill({ json: { creatorId, card: { spec: 'eros-character', spec_version: '1.1', data: { name: 'Maya', system_prompt: 'Maya is warm and thoughtful.', tip_personality: 'Friendly', art_metadata: {} } }, provisioned: true, provisioning: genomeReads === 1, provisioningAvailable: true } });
    } else if (url.pathname === `/creator/me/personas/${creatorId}/test-chat`) {
      if (genomeReads < 2) {
        await route.fulfill({ status: 409, json: { code: 'MY_AI_TEST_CHAT_PERSONA_UPDATING' } });
        return;
      }
      await route.fulfill({ json: { enabled: true, started: messages.length > 0 || generation > 1, generation, remaining: 5, resetsAt: '2026-12-12T00:00:00.000Z' } });
    } else if (url.pathname.endsWith('/test-chat/start') || url.pathname.endsWith('/test-chat/history')) {
      await route.fulfill({ json: { generation, items: messages, nextCursor: null, remaining: 5 } });
    } else if (url.pathname.endsWith('/test-chat/messages') && route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      expect(body.generation).toBe(generation);
      sentMessageId += 1;
      const userItem = { id: `preview-user-${sentMessageId}`, clientMessageId: body.clientMessageId, role: 'user' as const, text: body.text, occurredAt: new Date().toISOString() };
      const assistantItem = { id: `preview-assistant-${sentMessageId}`, role: 'assistant' as const, text: 'I enjoy quiet rainy afternoons.', occurredAt: new Date(Date.now() + 1000).toISOString() };
      messages = [...messages, userItem, assistantItem];
      await route.fulfill({ json: { generation, item: assistantItem, remaining: 4 } });
    } else if (url.pathname.endsWith('/test-chat/reset') && route.request().method() === 'POST') {
      expect(route.request().postDataJSON().generation).toBe(generation);
      generation += 1;
      messages = [];
      await route.fulfill({ json: { generation, items: [], nextCursor: null, remaining: 5 } });
    } else {
      await route.fallback();
    }
  });

  await page.goto('/creator/dashboard');
  await expect(page.getByRole('region', { name: 'Creator Dashboard' })).toBeVisible();
  await page.getByRole('tab', { name: 'My AI', exact: true }).click();
  await expect(page.getByText('Customize how your AI talks to subscribers.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Start test chat' }).click();
  await expect(page.getByRole('region', { name: 'Test your AI conversation' })).toBeVisible();
  await expect(page.getByText('Only you can see this conversation. Your subscribers are not affected.')).toBeVisible();
  const composer = page.getByRole('textbox', { name: 'Write a message' });
  await expect(page.locator('.gpoint-app-header')).toBeVisible();
  await expect(page.locator('.gpoint-profile-mode-switch')).toBeHidden();
  await expect(page.locator('.creator-dashboard-tabs')).toBeHidden();
  await composer.focus();
  expect(await composer.evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px');
  for (const width of [320, 360, 390, 393, 430]) {
    await page.setViewportSize({ width, height: 560 });
    const bounds = await page.getByRole('region', { name: 'Test your AI conversation' }).boundingBox();
    const input = await composer.boundingBox();
    expect(bounds).not.toBeNull();
    expect(input).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
    expect(input!.x + input!.width).toBeLessThanOrEqual(width + 1);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await composer.fill('What do you like about rainy days?');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByText('I enjoy quiet rainy afternoons.')).toBeVisible();
  await expect(page.getByText('What do you like about rainy days?')).toBeVisible();

  const directory = '/private/tmp/my-ai-test-chat-browser-smoke';
  await mkdir(directory, { recursive: true });
  for (const width of [320, 360, 390, 430, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole('region', { name: 'Test your AI conversation' })).toBeVisible();
    const layout = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, document: document.documentElement.scrollWidth }));
    expect(layout.document, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(layout.viewport);
    await page.screenshot({ path: join(directory, `my-ai-test-chat-${width}.png`), fullPage: true });
  }

  await page.locator('.my-ai-test-chat-reset').click();
  await expect(page.getByText('Start a fresh conversation?')).toBeVisible();
  await page.getByRole('button', { name: 'Reset conversation' }).click();
  await expect(page.getByText('Start a conversation with your AI')).toBeVisible();
  expect(errors).toEqual([]);
});
