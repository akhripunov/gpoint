import { test, expect } from './test';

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
  await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('button', { name: /Settings/ }).click();
  await page.getByRole('button', { name: /App language/ }).click();
  await page.getByRole('button', { name: 'Русский', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Основная навигация' })).toBeVisible();
  await page.goto(url);
  await expect(page.getByRole('navigation', { name: 'Основная навигация' })).toBeVisible();
  await page.getByRole('button', { name: 'Профиль', exact: true }).click();
  await page.getByRole('button', { name: /Настройки/ }).click();
  await page.getByRole('button', { name: /Язык приложения/ }).click();
  await page.getByRole('button', { name: 'Автоматически (Telegram)' }).click();
  await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
});
