import { expect, test, type Page } from '@playwright/test';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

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

async function installCreatorGenomeMocks(page: Page) {
  let savedCard: unknown = originalCard;
  let submittedRequest: any;
  await page.route('http://127.0.0.1:5199/creator/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/creator/channel/selection/prepare') {
      await route.fulfill({ json: { requestId: 'fixture-request', challengeId: 'fixture-challenge' } });
    } else if (url.pathname === '/creator/me') {
      await route.fulfill({ json: { creator: { id: 'fixture-maya', displayName: 'Maya', slug: 'maya', bio: '', status: 'APPROVED' }, vip: null } });
    } else if (url.pathname === '/creator/me/dashboard') {
      await route.fulfill({ json: { creator: { id: 'fixture-maya', displayName: 'Maya', slug: 'maya', status: 'APPROVED' }, channel: null, stats: null, importedPosts: [] } });
    } else if (url.pathname === '/creator/me/telegram-channel') {
      await route.fulfill({ json: { id: null, status: 'DISCONNECTED' } });
    } else if (url.pathname === '/creator/me/posts') {
      await route.fulfill({ json: { items: [], nextCursor: null } });
    } else if (url.pathname === '/creator/me/analytics') {
      await route.fulfill({ json: { profileViews: 0, followers: 0, postViews: 0, reelViews: 0 } });
    } else if (url.pathname === '/creator/me/personas') {
      await route.fulfill({ json: { items: [{ id: 'fixture-maya', displayName: 'Maya', slug: 'maya', status: 'APPROVED', isTestPersona: false, provisioned: true }] } });
    } else if (url.pathname === '/creator/me/persona-genome' && route.request().method() === 'GET') {
      await route.fulfill({ json: { creatorId: 'fixture-maya', card: savedCard, provisioned: true } });
    } else if (url.pathname === '/creator/me/persona-genome' && route.request().method() === 'PATCH') {
      submittedRequest = JSON.parse(route.request().postData() ?? '{}');
      savedCard = submittedRequest.card;
      await route.fulfill({ json: { saved: true } });
    } else {
      await route.fallback();
    }
  });
  return () => submittedRequest;
}

test('Persona Genome editor upgrades legacy v1.1 to v1.6.2 and round-trips native preferences', async ({ page }) => {
  const { errors } = await installMiniAppBrowserMocks(page);
  const submitted = await installCreatorGenomeMocks(page);
  await page.goto('/creator/dashboard');
  await expect(page.getByRole('heading', { name: 'Creator Dashboard' })).toBeVisible();
  await page.getByRole('tab', { name: 'My AI', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Persona Genome', exact: true })).toBeVisible();
  await expect(page.getByLabel('Character age')).toHaveValue('32');
  await expect(page.getByLabel('Character timezone')).toHaveValue('Europe/London');
  await expect(page.getByLabel('Character habits')).toHaveValue('Keeps a planner');
  await expect(page.getByLabel('Character gender')).toHaveValue('female');
  await expect(page.getByLabel('Character hometown')).toHaveValue('Bristol');
  await expect(page.getByLabel('Employment level', { exact: true })).toContainText('Full time');
  await expect(page.getByLabel('Outdoor preference', { exact: true })).toContainText('No strong preference');
  await page.getByLabel('Character and temperament').fill('Patient, curious, and gently playful.');
  await page.getByLabel('Lucky colour').fill('Blue');
  await page.getByLabel('Clothing preferences').fill('Simple linen');
  await page.getByLabel('Likes hot pot', { exact: true }).click();
  await page.getByRole('option', { name: 'Yes', exact: true }).click();
  await page.getByLabel('Attachment style', { exact: true }).click();
  await page.getByRole('option', { name: 'Anxious', exact: true }).click();
  await page.getByLabel('Empathy', { exact: true }).click();
  await page.getByRole('option', { name: 'No', exact: true }).click();
  await page.getByLabel('World setting', { exact: true }).click();
  await page.getByRole('option', { name: 'Wizard school', exact: true }).click();
  await page.getByLabel('Fighting preference', { exact: true }).click();
  await page.getByRole('option', { name: 'Dislike', exact: true }).click();
  await page.getByLabel('Camping preference', { exact: true }).click();
  await page.getByRole('option', { name: 'Love', exact: true }).click();
  await page.getByLabel('Likes cooking', { exact: true }).click();
  await page.getByRole('option', { name: 'Yes', exact: true }).click();
  await page.getByLabel('Reading preference', { exact: true }).click();
  await page.getByRole('option', { name: 'Love', exact: true }).click();
  await page.getByLabel('Music taste', { exact: true }).fill('Jazz');
  await page.getByLabel('Species', { exact: true }).fill('angel');
  await page.getByRole('button', { name: 'Save character details' }).click();
  await expect.poll(() => submitted()).toBeTruthy();
  const request = submitted();
  const card = request.card;
  expect(request.creatorId).toBe('fixture-maya');
  expect(card.spec_version).toBe('1.6.2');
  expect(card.data.art_metadata).toMatchObject({ avoidant: false, empathy: false, setting: 'wizard_school', fighting: 'dislike', camping: 'love', cooking: true, reading: 'love', music_taste: 'Jazz', species: 'angel' });
  expect(card.data.art_metadata).not.toHaveProperty('fear_cold');
  expect(card.data.art_metadata.lucky_color).toBe('Blue');
  expect(card.data.art_metadata.clothing).toBe('Simple linen');
  expect(card.data.art_metadata.hotpot).toBe(true);
  expect(card.data.art_metadata).not.toHaveProperty('ice');
  expect(card.data.tip_personality).toBe('A short existing tip close.');
  expect(card.data.system_prompt).toContain('An authored opening that should remain intact.');
  expect(card.data.system_prompt).toContain('Patient, curious, and gently playful.');
  expect(card.data.art_metadata.age).toBe(32);
  expect(card.data.art_metadata.timezone).toBe('Europe/London');
  expect(card.data.art_metadata.quirks).toEqual(['Keeps a planner']);
  expect(card.data.art_metadata.topics).toEqual(['ceramics', 'old libraries']);
  expect(card.data.art_metadata.extension).toEqual({ preserve: true });
  await page.reload();
  await page.getByRole('tab', { name: 'My AI', exact: true }).click();
  await expect(page.getByLabel('Character and temperament')).toHaveValue('Patient, curious, and gently playful.');
  await expect(page.getByLabel('Character age')).toHaveValue('32');
  await expect(page.getByLabel('Lucky colour')).toHaveValue('Blue');
  await expect(page.getByLabel('Clothing preferences')).toHaveValue('Simple linen');
  await expect(page.getByLabel('Likes hot pot', { exact: true })).toContainText('Yes');
  await expect(page.getByLabel('Attachment style', { exact: true })).toContainText('Anxious');
  await expect(page.getByLabel('Empathy', { exact: true })).toContainText('No');
  await expect(page.getByLabel('World setting', { exact: true })).toContainText('Wizard school');
  await expect(page.getByLabel('Fighting preference', { exact: true })).toContainText('Dislike');
  await expect(page.getByLabel('Camping preference', { exact: true })).toContainText('Love');
  await expect(page.getByLabel('Music taste', { exact: true })).toHaveValue('Jazz');
  await expect(page.getByLabel('Species', { exact: true })).toHaveValue('angel');
  expect(errors).toEqual([]);
});
