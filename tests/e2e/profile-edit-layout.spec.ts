import { test, expect } from './test';
import { creatorPage } from './helpers';

test('Edit Profile expands in place below the identity card and restores it', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/creator/me/telegram-channel', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ id: 'e2e-channel', title: 'E2E Channel', status: 'CONNECTED', publicationMode: 'MINI_APP_AND_WEB', importPaused: false }),
  }));
  await creatorPage(page, 'profile-edit-layout');
  const modes = page.getByRole('tablist', { name: 'Profile mode' });
  await modes.getByRole('tab', { name: 'My Profile' }).click();
  const edit = page.getByRole('button', { name: 'Edit Profile' });
  const identity = page.locator('.profile-identity-header');
  const premium = page.getByRole('region', { name: 'GPoint Premium' });
  for (const width of [360, 390, 393, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await edit.click();
    const form = page.getByRole('form', { name: 'Edit Profile' });
    await expect(form).toBeVisible();
    await expect(edit).toHaveAttribute('aria-expanded', 'true');
    await expect(identity).toBeVisible();
    await expect(premium).toHaveCount(1);
    await expect(modes.getByRole('tab', { name: 'My Profile' })).toHaveAttribute('aria-selected', 'true');
    await expect.poll(async () => {
      const header = await identity.boundingBox();
      const panel = await form.boundingBox();
      return header && panel ? panel.y - (header.y + header.height) : -1;
    }).toBeGreaterThanOrEqual(0);
    const geometry = await form.evaluate(element => ({
      width: element.getBoundingClientRect().width, viewport: innerWidth,
    }));
    expect(geometry.width).toBeLessThanOrEqual(geometry.viewport);
    if (width === 390) await page.screenshot({ path: testInfo.outputPath('profile-edit-390.png'), scale: 'css' });
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(form).toHaveCount(0);
    await expect(edit).toHaveAttribute('aria-expanded', 'false');
    await expect(identity).toBeVisible();
    await expect(premium).toBeVisible();
    await edit.click();
    await expect(form).toBeVisible();
    await edit.click();
    await expect(form).toHaveCount(0);
  }
  await edit.click();
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByRole('form', { name: 'Edit Profile' })).toHaveCount(0);
  await expect(identity).toBeVisible();
});
