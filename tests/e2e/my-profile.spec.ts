import { test, expect } from './test';

test('consumer My Profile uses its GPoint pseudonym and keeps existing profile sections', async ({ page }) => {
  await page.goto('/?e2eUserId=991234567');
  await expect(page.getByRole('button', { name: 'Profile', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await expect(page.getByText('MY PROFILE', { exact: true })).toBeVisible();
  const identity = page.locator('.profile-name-block h1');
  await expect(identity).toHaveText(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
  await expect(page.locator('.profile-name-block .handle')).toHaveText(/^@[a-z0-9]+(?:-[a-z0-9]+)*-\d{4}$/);
  await expect(page.getByText('Local Dev', { exact: true })).toHaveCount(0);
  await expect(page.getByText('dev-browser-user', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit Profile' }).click();
  await expect(page.getByLabel('Display name')).toBeVisible();
  await expect(page.getByLabel('Username')).toBeVisible();
  await expect(page.getByText('Changing your display name does not change your username.')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Saved: unavailable')).toBeVisible();
  await expect(page.getByText('Following', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Following: unavailable')).toBeVisible();
  await expect(page.getByText('My Subscription', { exact: true })).toBeVisible();
  await expect(page.getByText('Wallet', { exact: true })).toBeVisible();
  await expect(page.getByText('Settings', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Creator tools/ })).toBeVisible();
  await expect(page.getByText('Preferences', { exact: true })).toHaveCount(0);
  await expect(page.getByText('GPoint creator', { exact: true })).toHaveCount(0);
});
