import { test, expect } from './test';

test('Premium displays server price and waits for server confirmation', async ({ page }) => {
  let status = 'NONE';
  let canceled = false;
  await page.route('https://telegram.org/js/telegram-web-app.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: 'window.Telegram = { WebApp: { initData: "", initDataUnsafe: {}, ready() {}, openInvoice(url, callback) { callback("paid"); } } };'
  }));
  await page.route('**/premium/state', route => route.fulfill({ json: {
    planVersion: 'premium-monthly-v1', priceStars: 42, purchaseAvailable: true, status,
    expiresAt: status === 'ACTIVE' ? '2027-01-12T00:00:00Z' : null, renewalStatus: canceled ? 'OFF' : 'ON'
  } }));
  await page.route('**/premium/invoice', route => route.fulfill({ json: { invoiceUrl: 'https://t.me/$test', subscriptionId: 'fixture' } }));
  await page.route('**/premium/renewal', async route => { canceled = (await route.request().postDataJSON()).canceled; await route.fulfill({ json: { renewalStatus: canceled ? 'OFF' : 'ON' } }); });
  await page.goto('/?e2eUserId=991234567');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  const card = page.getByRole('region', { name: 'GPoint Premium' });
  await card.getByRole('button', { name: 'Explore Premium' }).click();
  await expect(card.getByText(/42 Stars/)).toBeVisible();
  await card.getByRole('button', { name: 'Subscribe', exact: true }).click();
  await expect(card.getByText(/awaiting server confirmation/)).toBeVisible();
  status = 'ACTIVE';
  await page.reload();
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await card.getByRole('button', { name: 'Explore Premium' }).click();
  await card.getByRole('button', { name: 'Cancel renewal' }).click();
  await expect(card.getByRole('button', { name: 'Resume renewal' })).toBeVisible();
  await card.getByRole('button', { name: 'Resume renewal' }).click();
  await expect(card.getByRole('button', { name: 'Cancel renewal' })).toBeVisible();
});

test('Premium never offers a purchase without a configured price', async ({ page }) => {
  await page.route('**/premium/state', route => route.fulfill({ json: {
    planVersion: 'premium-monthly-v1', priceStars: null, purchaseAvailable: false, status: 'NONE', expiresAt: null, renewalStatus: 'UNKNOWN'
  } }));
  await page.goto('/?e2eUserId=991234568');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  const card = page.getByRole('region', { name: 'GPoint Premium' });
  await card.getByRole('button', { name: 'Explore Premium' }).click();
  await expect(card.getByText('Purchasing is unavailable.')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Subscribe', exact: true })).toHaveCount(0);
});
