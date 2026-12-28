import { expect, test, type Page } from '@playwright/test';
import { installMiniAppBrowserMocks } from './miniapp-mocks';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const originalCard = {
  spec: 'eros-character',
  spec_version: '1.1',
  data: {
    name: 'Maya',
    system_prompt: 'An authored opening that should remain intact.',
    tip_personality: 'A short existing tip close.',
    art_metadata: {
      age: 32,
      timezone: 'Europe/London',
      gender: 'female',
      hometown: 'Bristol',
      employed: 'full_time',
      outdoorsy: 'neutral',
      backstory: 'Biography: Grew up in Bristol.\nProfession: Librarian\nDaily schedule: Works mornings\nCharacter: Patient and curious.',
      speech_style: 'Warm and concise.',
      topics: ['ceramics', 'old libraries'],
      quirks: ['Keeps a planner'],
      extension: { preserve: true },
    },
  },
};

async function installCreatorGenomeMocks(page: Page, initialPersonas = [{ id: 'fixture-maya', displayName: 'Maya', slug: 'maya', status: 'APPROVED', isTestPersona: false, telegramConnected: false, provisioned: true }, { id: 'fixture-test', displayName: 'Synthetic QA', slug: 'synthetic-qa', status: 'DRAFT', isTestPersona: true, telegramConnected: false, provisioned: true }], failSave = false, syncUnavailable = false) {
  let savedCard: any = originalCard;
  let submittedRequest: any;
  let failNextSave = failSave;
  let provisioning = false;
  let provisioningAvailable = true;
  await page.route('http://127.0.0.1:5399/creator/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/creator/channel/selection/prepare') {
      await route.fulfill({ json: { requestId: 'fixture-request', challengeId: 'fixture-challenge' } });
    } else if (url.pathname === '/creator/me') {
      await route.fulfill({ json: { creator: { id: 'fixture-maya', displayName: 'Maya', slug: 'maya', bio: '', status: 'APPROVED' }, creatorRegistered: true, vip: null } });
    } else if (url.pathname === '/creator/me/dashboard') {
      await route.fulfill({ json: { creator: { id: 'fixture-maya', displayName: 'Maya', slug: 'maya', status: 'APPROVED' }, channel: null, stats: null, importedPosts: [] } });
    } else if (url.pathname === '/creator/me/telegram-channel') {
      await route.fulfill({ json: { id: null, status: 'DISCONNECTED' } });
    } else if (url.pathname === '/creator/me/posts') {
      await route.fulfill({ json: { items: [], nextCursor: null } });
    } else if (url.pathname === '/creator/me/analytics') {
      await route.fulfill({ json: { profileViews: 0, followers: 0, postViews: 0, reelViews: 0 } });
    } else if (url.pathname === '/creator/me/personas') {
      await route.fulfill({ json: { items: initialPersonas } });
    } else if (/^\/creator\/me\/personas\/[^/]+\/test-chat$/.test(url.pathname)) {
      await route.fulfill({ json: { enabled: true, started: false, generation: 1, remaining: 5, resetsAt: null } });
    } else if (url.pathname === '/creator/me/persona-genome' && route.request().method() === 'GET') {
      const creatorId = url.searchParams.get('creatorId');
      await route.fulfill({ json: { creatorId, card: savedCard, provisioned: true, provisioning, provisioningAvailable } });
    } else if (url.pathname === '/creator/me/persona-genome' && route.request().method() === 'PATCH') {
      submittedRequest = JSON.parse(route.request().postData() ?? '{}');
      if (failNextSave) {
        failNextSave = false;
        await route.fulfill({ status: 503, json: { message: 'temporarily unavailable' } });
      } else {
        savedCard = submittedRequest.card;
        provisioningAvailable = !syncUnavailable;
        provisioning = provisioningAvailable;
        await route.fulfill({ json: { saved: true, queuedForErosSync: provisioningAvailable, provisioningAvailable, card: savedCard } });
      }
    } else {
      await route.fallback();
    }
  });
  return {
    submitted: () => submittedRequest,
    setProvisioning: (value: boolean) => { provisioning = value; },
    getSaved: () => savedCard,
  };
}

async function openMyAi(page: Page) {
  await page.goto('/creator/dashboard');
  await expect(page.getByRole('region', { name: 'Creator Dashboard' })).toBeVisible();
  await page.getByRole('tab', { name: 'My AI', exact: true }).click();
  await expect(page.getByText('Customize how your AI talks to subscribers.', { exact: true })).toBeVisible();
}

async function captureResponsiveLayout(page: Page, name: string) {
  if (process.env.GPOINT_CAPTURE_MY_AI !== '1') return;
  const directory = '/private/tmp/gpoint-my-ai-v2-screenshots';
  await mkdir(directory, { recursive: true });
  for (const width of [320, 360, 390, 430, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
    }));
    expect(dimensions.document, `${name} overflows at ${width}px`).toBeLessThanOrEqual(dimensions.viewport);
    if (width === 320) {
      await expect(page.locator('.creator-dashboard-tabs')).toHaveCSS('display', 'grid');
      await expect(page.locator('.creator-dashboard-tabs')).toHaveCSS('gap', '5px');
    }
    await page.screenshot({ path: join(directory, `${name}-${width}.png`) });
    {
      const actionLabel = name.includes('communication') ? 'Save personalization' : 'Continue';
      const save = page.getByRole('button', { name: actionLabel, exact: true });
      const navigation = page.locator('.gpoint-bottom-nav');
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await save.scrollIntoViewIfNeeded();
      const saveBounds = await save.boundingBox();
      const navigationBounds = await navigation.boundingBox();
      expect(saveBounds).not.toBeNull();
      expect(navigationBounds).not.toBeNull();
      expect(saveBounds!.y + saveBounds!.height, `${name} action overlaps navigation at ${width}px`).toBeLessThanOrEqual(navigationBounds!.y);
      if ([320, 390, 1280].includes(width)) {
        await page.screenshot({ path: join(directory, `${name}-action-${width}.png`) });
      }
      await page.evaluate(() => document.scrollingElement?.scrollTo(0, 0));
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

test('My AI guided personalization maps and saves all three sections without exposing Genome fields', async ({ page }) => {
  const { errors } = await installMiniAppBrowserMocks(page);
  const mocks = await installCreatorGenomeMocks(page);
  await openMyAi(page);

  await expect(page.getByLabel('Name')).toHaveValue('Maya');
  await expect(page.getByLabel('Age (optional)')).toHaveValue('32');
  await expect(page.getByLabel('City (optional)')).toHaveValue('Bristol');
  await expect(page.getByRole('button', { name: 'ceramics', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Synthetic QA' })).toHaveCount(0);
  await expect(page.getByLabel('AI character')).toHaveCount(0);
  await expect(page.getByText('Persona Genome')).toHaveCount(0);
  await expect(page.getByText('Test your AI')).toBeVisible();
  await captureResponsiveLayout(page, 'about-me');

  await page.getByRole('button', { name: 'Travel', exact: true }).click();
  await page.getByPlaceholder('Add your own interest').fill('Synthwave');
  await page.getByRole('button', { name: 'Add interest' }).click();
  await page.getByLabel('Anything else about you?').fill('I love long evening walks.');
  await page.getByRole('tab', { name: 'Personality' }).click();
  await captureResponsiveLayout(page, 'personality');
  await page.getByRole('button', { name: 'Friendly', exact: true }).click();
  await page.getByRole('button', { name: 'Curious', exact: true }).click();
  await page.getByLabel('Anything else about your personality?').fill("I'm shy at first, but I love making people laugh.");
  await page.getByRole('tab', { name: 'Communication' }).click();
  await captureResponsiveLayout(page, 'communication');
  await page.getByRole('button', { name: 'Warm & caring', exact: true }).click();
  await page.getByRole('button', { name: 'Short', exact: true }).click();
  await page.getByRole('button', { name: 'Sometimes', exact: true }).click();
  await page.getByLabel('Anything else about your style?').fill('I like jokes and informal conversations.');
  await page.getByRole('button', { name: 'Save personalization' }).click();

  await expect.poll(() => mocks.submitted()).toBeTruthy();
  const request = mocks.submitted();
  const card = request.card;
  expect(request.creatorId).toBe('fixture-maya');
  expect(card.spec_version).toBe('1.7.3');
  expect(card.data.art_metadata).toMatchObject({ age: 32, hometown: 'Bristol', extension: { preserve: true }, quirks: ['Keeps a planner'] });
  expect(card.data.art_metadata.topics).toEqual(['ceramics', 'old libraries', 'Travel', 'Synthwave']);
  expect(card.data.art_metadata.gpoint_guided_personalization_v2).toMatchObject({ interests: ['ceramics', 'old libraries', 'Travel', 'Synthwave'], traits: ['Friendly', 'Curious'], tone: 'warm', messageLength: 'short', emojis: 'sometimes' });
  expect(card.data.art_metadata.backstory).toContain('Biography: I love long evening walks.');
  expect(card.data.art_metadata.backstory).toContain('Traits: Friendly, Curious.');
  expect(card.data.art_metadata.speech_style).toContain('Tone of voice: Warm & caring.');
  expect(card.data.art_metadata.speech_style).toContain('Message length: Short.');
  expect(card.data.art_metadata.speech_style).toContain('Emoji use: Sometimes.');
  expect(card.data.tip_personality).toBe('A short existing tip close.');
  expect(card.data.system_prompt).toContain('An authored opening that should remain intact.');
  expect(card.data.system_prompt).toContain("I'm shy at first, but I love making people laugh.");
  await expect(page.getByRole('region', { name: 'Test your AI' }).getByText('Updating your AI…')).toBeVisible();
  mocks.setProvisioning(false);
  await page.waitForTimeout(3200);
  await expect(page.getByText('Ready', { exact: true })).toBeVisible();
  await captureResponsiveLayout(page, 'saved-communication');

  await page.reload();
  await page.getByRole('tab', { name: 'My AI', exact: true }).click();
  await captureResponsiveLayout(page, 'saved-about-me');
  await expect(page.getByRole('button', { name: 'Travel', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Synthwave', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'Personality' }).click();
  await captureResponsiveLayout(page, 'saved-personality');
  await expect(page.getByRole('button', { name: 'Friendly', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Anything else about your personality?')).toHaveValue("I'm shy at first, but I love making people laugh.");
  await page.getByRole('tab', { name: 'Communication' }).click();
  await captureResponsiveLayout(page, 'saved-communication-reloaded');
  await expect(page.getByRole('button', { name: 'Warm & caring', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Anything else about your style?')).toHaveValue('I like jokes and informal conversations.');
  expect(errors).toEqual([]);
});

test('My AI keeps edits on save failure and warns before leaving the personalization flow', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  await installCreatorGenomeMocks(page, undefined, true);
  await openMyAi(page);
  await page.getByLabel('Anything else about you?').fill('Keep this on failure.');
  await page.getByRole('tab', { name: 'Communication' }).click();
  await page.getByRole('button', { name: 'Warm & caring', exact: true }).click();
  await page.getByRole('button', { name: 'Save personalization' }).click();
  await expect(page.getByRole('alert')).toContainText("Couldn't save changes. Try again.");
  await expect(page.getByRole('tab', { name: 'About me' })).toBeVisible();
  await page.getByRole('tab', { name: 'About me' }).click();
  await expect(page.getByLabel('Anything else about you?')).toHaveValue('Keep this on failure.');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('tab', { name: 'Overview', exact: true }).click();
  await expect(page.getByRole('tabpanel', { name: 'Overview' })).toBeVisible();
});

test('My AI never reports Ready when legacy Eros mapping cannot be provisioned', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  await installCreatorGenomeMocks(page, undefined, false, true);
  await openMyAi(page);
  await page.getByLabel('Age (optional)').fill('33');
  await page.getByRole('tab', { name: 'Communication' }).click();
  await page.getByRole('button', { name: 'Save personalization' }).click();
  await expect(page.getByText('Eros sync is unavailable for this character.', { exact: true })).toBeVisible();
  await expect(page.getByText('Ready', { exact: true })).toHaveCount(0);
});

test('My AI shows a character picker only when there are multiple non-test personas', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  const personas = [
    { id: 'fixture-maya', displayName: 'Maya', slug: 'maya', status: 'APPROVED', isTestPersona: false, telegramConnected: true, provisioned: true },
    { id: 'fixture-alex', displayName: 'Alex', slug: 'alex', status: 'APPROVED', isTestPersona: false, telegramConnected: false, provisioned: true },
    { id: 'fixture-test', displayName: 'Synthetic QA', slug: 'synthetic-qa', status: 'DRAFT', isTestPersona: true, telegramConnected: false, provisioned: true },
  ];
  await installCreatorGenomeMocks(page, personas);
  await openMyAi(page);
  await expect(page.getByLabel('AI character')).toBeVisible();
  await expect(page.getByLabel('Name')).toBeDisabled();
  await expect(page.getByText('Synced from your connected Telegram channel.')).toBeVisible();
  await page.getByLabel('AI character').click();
  await expect(page.getByText('Synthetic QA')).toHaveCount(0);
});
