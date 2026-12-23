import { test, expect } from './test';
import { creatorPage } from './helpers';

test('a returning creator resumes a verified saved installation from the home screen', async ({ page }) => {
  let connected = false;
  let payload: unknown;
  await page.route('**/creator/me', route => route.fulfill({ json: { creator: connected ? { id: 'creator', status: 'APPROVED' } : null, creatorRegistered: connected } }));
  await page.route('**/creator/channel/pending', route => route.fulfill({ json: connected ? { status: 'NONE' } : { status: 'RECOVERABLE', challengeId: 'saved-attempt', canAutoResume: true } }));
  await page.route('**/creator/channel/start', route => { payload = route.request().postDataJSON(); return route.fulfill({ json: { status: 'VERIFYING', challengeId: 'saved-attempt' } }); });
  await page.route('**/creator/channel/start/saved-attempt', route => { connected = true; return route.fulfill({ json: { status: 'CONNECTED' } }); });
  await page.goto('/?e2eUserId=290000001');
  await expect(page.getByRole('region', { name: 'Creator Dashboard' })).toBeVisible();
  expect(payload).toEqual({ resumeAttemptId: 'saved-attempt', autoResume: true });
});

test('a saved attempt without consent never resumes automatically', async ({ page }) => {
  let starts = 0;
  await page.route('**/creator/me', route => route.fulfill({ json: { creator: null, creatorRegistered: false } }));
  await page.route('**/creator/channel/pending', route => route.fulfill({ json: { status: 'RECOVERABLE', challengeId: 'saved-attempt', canAutoResume: false } }));
  await page.route('**/creator/channel/start', route => { starts++; return route.fulfill({ json: {} }); });
  await page.goto('/?e2eUserId=290000002');
  await expect(page.getByRole('button', { name: 'Profile', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('button', { name: 'Become a creator' }).click();
  await expect(page.getByRole('button', { name: 'Resume connection' })).toBeVisible();
  expect(starts).toBe(0);
});

test('reopening onboarding restores verification and offers explicit recovery after expiry', async ({ page }) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', route => route.fulfill({ contentType: 'application/javascript',
    body: `window.Telegram = { WebApp: { initData: '', initDataUnsafe: { user: { language_code: 'en' } }, ready() {}, openTelegramLink() { window.openedAgain = true; } } };` }));
  let connected = false;
  let resumed = false;
  await page.route('**/creator/me', route => route.fulfill({ json: { creator: connected ? { id: 'creator', status: 'APPROVED' } : null, creatorRegistered: connected } }));
  await page.route('**/creator/channel/agreement', route => route.fulfill({ json: { agreement: null } }));
  await page.route('**/creator/channel/pending', route => route.fulfill({ json: { status: 'RECOVERABLE', challengeId: 'old-attempt' } }));
  await page.route('**/creator/channel/start', route => {
    resumed = route.request().postDataJSON().resumeAttemptId === 'old-attempt';
    return route.fulfill({ json: { status: 'VERIFYING', challengeId: 'new-attempt' } });
  });
  await page.route('**/creator/channel/start/new-attempt', route => {
    connected = true;
    return route.fulfill({ json: { status: 'CONNECTED' } });
  });
  await page.goto('/creator');
  await page.getByRole('button', { name: 'Resume connection' }).click();
  await expect(page.getByRole('region', { name: 'Creator Dashboard' })).toBeVisible();
  expect(resumed).toBe(true);
  expect(await page.evaluate(() => (window as any).openedAgain)).toBeUndefined();
});

for (const language of ['en', 'ru'] as const) {
  test(`channel connection uses the shared agreement screen (${language})`, async ({ page }) => {
    await page.route('https://telegram.org/js/telegram-web-app.js', route => route.fulfill({ contentType: 'application/javascript',
      body: `window.Telegram = { WebApp: { initData: '', initDataUnsafe: { user: { language_code: '${language}' } }, ready() {}, openTelegramLink(url) { window.openedChannelLink = url; } } };` }));
    if (language === 'ru') await page.addInitScript(() => Object.defineProperty(navigator, 'language', { get: () => 'ru-RU' }));
    let connected = false;
    await page.route('**/creator/me', route => route.fulfill({ json: { creator: connected ? { id: 'creator', displayName: 'Creator', status: 'APPROVED' } : null, creatorRegistered: connected } }));
    await page.route('**/creator/channel/agreement', route => route.fulfill({ json: { agreement: { version: 'test-v1', url: 'https://example.com/creator-agreement' } } }));
    let payload: any;
    await page.route('**/creator/channel/start', route => { payload = route.request().postDataJSON(); return route.fulfill({ json: { challengeId: 'test-challenge', status: 'WAITING_FOR_CHANNEL' } }); });
    await page.route('**/creator/channel/start/test-challenge', route => route.fulfill({ json: { status: 'WAITING_FOR_CHANNEL' } }));
    await page.goto('/creator');
    const title = page.getByRole('heading', { name: language === 'ru' ? 'Подключите канал Telegram' : 'Connect your Telegram channel', exact: true });
    await expect(title).toBeVisible();
    await expect(page.getByRole('link', { name: language === 'ru' ? 'условия соглашения автора' : 'Creator Agreement terms' })).toHaveAttribute('href', 'https://example.com/creator-agreement');
    await page.getByRole('button', { name: language === 'ru' ? 'Подключить канал' : 'Connect channel' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).openedChannelLink)).toContain('startchannel&admin=post_messages');
    expect(payload).toEqual({ agreementVersion: 'test-v1', accepted: true, importConsentVersion: 'channel-rights-v4' });
  });
}

for (const language of ['en', 'ru'] as const) {
  test(`channel connection works without a published agreement (${language})`, async ({ page }) => {
    await page.route('https://telegram.org/js/telegram-web-app.js', route => route.fulfill({ contentType: 'application/javascript',
      body: `window.Telegram = { WebApp: { initData: '', initDataUnsafe: { user: { language_code: '${language}' } }, ready() {}, openTelegramLink(url) { window.openedChannelLink = url; } } };` }));
    if (language === 'ru') await page.addInitScript(() => Object.defineProperty(navigator, 'language', { get: () => 'ru-RU' }));
    await page.route('**/creator/me', route => route.fulfill({ json: { creator: null, creatorRegistered: false } }));
    await page.route('**/creator/channel/agreement', route => route.fulfill({ json: { agreement: null } }));
    let payload: unknown;
    await page.route('**/creator/channel/start', route => { payload = route.request().postDataJSON(); return route.fulfill({ json: { challengeId: 'test-challenge', status: 'WAITING_FOR_CHANNEL' } }); });
    await page.goto('/creator');
    await expect(page.getByText(language === 'ru' ? 'Подключая канал, вы подтверждаете права на публикуемый контент.' : 'By connecting a channel, you confirm you have rights to its content.', { exact: false })).toBeVisible();
    await expect(page.getByText(language === 'ru' ? 'GPoint автоматически импортирует и анализирует подходящие публикации с помощью ИИ (DeepSeek).' : 'GPoint automatically imports and analyzes eligible posts with AI (DeepSeek).', { exact: false })).toBeVisible();
    await expect(page.getByRole('link', { name: /Creator Agreement terms|условия соглашения автора/ })).toHaveCount(0);
    await page.getByRole('button', { name: language === 'ru' ? 'Подключить канал' : 'Connect channel' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).openedChannelLink)).toContain('startchannel&admin=post_messages');
    expect(payload).toEqual({ importConsentVersion: 'channel-rights-v4' });
  });
}

test('previous channel recovery verifies the installed bot without reopening Telegram', async ({ page }) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', route => route.fulfill({ contentType: 'application/javascript',
    body: `window.Telegram = { WebApp: { initData: '', initDataUnsafe: { user: { language_code: 'en' } }, ready() {}, openTelegramLink() { window.nativeSelectorCalled = true; } } };` }));
  let connected = false;
  let checks = 0;
  let payload: unknown;
  await page.route('**/creator/me/telegram-channel', route => route.fulfill({ json: { id: 'channel', title: 'Test channel', status: connected ? 'CONNECTED' : 'DISCONNECTED', disconnectPending: false } }));
  await page.route('**/creator/channel/agreement', route => route.fulfill({ json: { agreement: null } }));
  await page.route('**/creator/channel/start', route => {
    payload = route.request().postDataJSON();
    return route.fulfill({ json: { challengeId: 'recovery-challenge', status: 'VERIFYING' } });
  });
  await page.route('**/creator/channel/start/recovery-challenge', route => {
    connected = ++checks >= 2;
    return route.fulfill({ json: { status: connected ? 'CONNECTED' : 'VERIFYING' } });
  });
  await creatorPage(page, 'channel-recovery-no-event');
  const dashboard = page.getByRole('region', { name: 'Creator Dashboard' });
  await dashboard.getByRole('tab', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Connect channel', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Verify previous channel: Test channel', exact: true }).click();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  expect(payload).toEqual({ recoverPrevious: true, importConsentVersion: 'channel-rights-v4' });
  expect(checks).toBeGreaterThanOrEqual(2);
  expect(await page.evaluate(() => (window as any).nativeSelectorCalled)).toBeUndefined();
});
