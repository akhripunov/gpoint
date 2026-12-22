import { test, expect } from './test';
import { creatorPage } from './helpers';

test('Edit Profile replaces profile content below the mode switch and restores it', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/creator/me/telegram-channel', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ id: 'e2e-channel', title: 'E2E Channel', status: 'CONNECTED', publicationMode: 'MINI_APP_AND_WEB', importPaused: false }),
  }));
  await creatorPage(page, 'profile-edit-layout');
  const modes = page.getByRole('tablist', { name: 'Profile mode' });
  await modes.getByRole('tab', { name: 'My Profile' }).click();
  for (const width of [360, 390, 393, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await page.getByRole('button', { name: 'Edit Profile' }).click();
    const form = page.getByRole('form', { name: 'Edit Profile' });
    await expect(form).toBeVisible();
    await expect(page.getByRole('region', { name: 'GPoint Premium' })).toHaveCount(0);
    await expect(page.locator('.profile-identity-header')).toHaveCount(0);
    await expect(modes.getByRole('tab', { name: 'My Profile' })).toHaveAttribute('aria-selected', 'true');
    const geometry = await form.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const modes = document.querySelector('.gpoint-profile-mode-switch')!.getBoundingClientRect();
      const page = element.closest('.page')!;
      return { top: rect.top, bottom: modes.bottom, scrollTop: page.scrollTop, width: rect.width, viewport: innerWidth };
    });
    expect(geometry.top).toBeGreaterThanOrEqual(geometry.bottom);
    expect(geometry.top - geometry.bottom).toBeLessThanOrEqual(24);
    expect(geometry.scrollTop).toBe(0);
    expect(geometry.width).toBeLessThanOrEqual(geometry.viewport);
    if (width === 390) await page.screenshot({ path: testInfo.outputPath('profile-edit-390.png'), scale: 'css' });
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(form).toHaveCount(0);
    await expect(page.locator('.profile-identity-header')).toBeVisible();
    await expect(page.getByRole('region', { name: 'GPoint Premium' })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Edit Profile' }).click();
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByRole('form', { name: 'Edit Profile' })).toHaveCount(0);
  await expect(page.locator('.profile-identity-header')).toBeVisible();
});
