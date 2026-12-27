import { test, expect } from './test';
import { creatorPage } from './helpers';

test('Edit Profile expands in place below the identity card and restores it', async ({ page }, testInfo) => {
  await page.route('**/creator/me/telegram-channel', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ id: 'e2e-channel', title: 'E2E Channel', status: 'CONNECTED', publicationMode: 'MINI_APP_AND_WEB', importPaused: false }),
  }));
  await creatorPage(page, `profile-edit-layout-${testInfo.project.name}`);
  await page.setViewportSize({ width: 390, height: 844 });
  const modes = page.getByRole('tablist', { name: 'Profile mode' });
  await modes.getByRole('tab', { name: 'My Profile' }).click();
  const edit = page.getByRole('button', { name: 'Edit Profile' });
  const identity = page.locator('.profile-identity-header');
  const premium = page.getByRole('region', { name: 'GPoint Premium' });
  const panel = page.locator('#profile-edit-panel');
  const waitForOpen = async () => {
    await expect(edit).toHaveAttribute('aria-expanded', 'true');
    // The form stays mounted during the animated grid transition; accessibility
    // visibility alone does not mean that its buttons are fully exposed.
    await expect.poll(() => panel.evaluate(element =>
      element.getAnimations().every(animation => animation.playState === 'finished' || animation.playState === 'idle') &&
      element.getBoundingClientRect().height >= (element.firstElementChild?.scrollHeight ?? 0) - 1,
    ), { message: 'profile editor must finish expanding before interaction' }).toBe(true);
  };
  for (const width of [360, 390, 393, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await edit.click();
    const form = page.getByRole('form', { name: 'Edit Profile' });
    await expect(form).toBeVisible();
    await waitForOpen();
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
    await expect(panel).toBeHidden();
    await expect(edit).toHaveAttribute('aria-expanded', 'false');
    await expect(identity).toBeVisible();
    await expect(premium).toBeVisible();
    await edit.click();
    await expect(form).toBeVisible();
    await waitForOpen();
    await edit.click();
    await expect(form).toHaveCount(0);
    await expect(panel).toBeHidden();
  }
  await edit.click();
  const saveForm = page.getByRole('form', { name: 'Edit Profile' });
  await expect(saveForm).toBeVisible();
  await waitForOpen();
  await expect(saveForm.getByLabel('Display name')).not.toHaveValue('');
  await expect(saveForm.getByLabel('Username')).not.toHaveValue('');
  await expect.poll(() => saveForm.evaluate(form => form instanceof HTMLFormElement && form.checkValidity()),
    { message: 'existing profile values must be valid before Save' }).toBe(true);
  await saveForm.getByRole('button', { name: 'Save profile' }).click();
  await expect(saveForm).toHaveCount(0);
  await expect(edit).toHaveAttribute('aria-expanded', 'false');
  await expect(identity).toBeVisible();
});
