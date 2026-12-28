import { test, expect } from './test';

for (const scenario of [
  { telegram: 'ru', preference: null, oldCode: 'en', heading: 'Продолжить в GPoint' },
  { telegram: undefined, preference: null, oldCode: 'ru', heading: 'Continue to GPoint' },
  { telegram: 'es', preference: null, oldCode: 'ru', heading: 'Continue to GPoint' },
  { telegram: 'en', preference: 'ru', oldCode: 'en', heading: 'Продолжить в GPoint' },
]) {
  test(`entry language uses current Telegram and manual preference ${JSON.stringify(scenario)}`, async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'language', { get: () => 'en-US' });
    });
    await page.route('https://telegram.org/js/telegram-web-app.js', route => route.fulfill({
      contentType: 'application/javascript',
      body: `window.Telegram = { WebApp: { initData: '', initDataUnsafe: { user: ${JSON.stringify({ language_code: scenario.telegram })} }, ready() {} } };`,
    }));
    await page.route('**/me', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json(), appLanguage: scenario.preference, languageCode: scenario.oldCode } });
    });
    await page.route('**/app-age/state', route => route.fulfill({ json: {
      required: true, eligible: false, status: 'pending', method: 'unknown',
      assertedAt: null, expiresAt: null, selfAttestationAllowed: true,
    } }));
    await page.goto('/?e2eUserId=991234571');
    await expect(page.getByRole('heading', { name: scenario.heading })).toBeVisible();
  });
}

for (const width of [360, 390, 393, 430]) {
  test('language preference persists in Settings at ' + width, async ({ page }) => {
    const url = '/?e2eUserId=' + (Date.now() + width);
    await page.setViewportSize({ width, height: 844 });
    await page.goto(url);
    await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button', { name: 'Profile' }).click();
    await expect(page.getByRole('button', { name: /App language/ })).toHaveCount(0);
    await page.getByRole('button', { name: /Settings/ }).click();
    await page.getByRole('button', { name: /App language/ }).click();
    await page.getByRole('button', { name: 'Русский', exact: true }).click();
    await expect(page.getByRole('button', { name: /Язык приложения/ })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Основная навигация' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
    await page.goto(url);
    await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Профиль' }).click();
    await page.getByRole('button', { name: /Настройки/ }).click();
    await page.getByRole('button', { name: /Язык приложения/ }).click();
    await page.getByRole('button', { name: 'Автоматически (Telegram)' }).click();
    await expect(page.getByRole('button', { name: /App language/ })).toBeVisible();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.getByRole('button', { name: /Settings/ })).toBeVisible();
    await page.goto(url);
    await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
  });
}

test('automatic follows Telegram language on each opening and manual choice wins', async ({ page }) => {
  const url = '/?e2eUserId=' + Date.now();
  await page.route('https://telegram.org/js/telegram-web-app.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: 'window.Telegram = { WebApp: { initData: "", initDataUnsafe: { user: { language_code: "ru" } }, ready() {} } };',
  }));
  await page.goto(url);
  await expect(page.getByRole('navigation', { name: 'Основная навигация' })).toBeVisible();
  await page.getByRole('button', { name: 'Профиль', exact: true }).click();
  await page.getByRole('button', { name: /Настройки/ }).click();
  await page.getByRole('button', { name: /Язык приложения/ }).click();
  await page.getByRole('button', { name: 'English', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
  await page.goto(url);
  await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('button', { name: /Settings/ }).click();
  await page.getByRole('button', { name: /App language/ }).click();
  await page.getByRole('button', { name: 'Automatic (Telegram)' }).click();
  await expect(page.getByRole('navigation', { name: 'Основная навигация' })).toBeVisible();
  await page.goto(url);
  await expect(page.getByRole('navigation', { name: 'Основная навигация' })).toBeVisible();
});
