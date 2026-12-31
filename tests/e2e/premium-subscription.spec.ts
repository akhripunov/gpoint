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
  await card.getByRole('button', { name: 'Explore plans' }).click();
  await expect(card.getByText(/42 Stars/)).toBeVisible();
  await card.getByRole('button', { name: 'Subscribe', exact: true }).click();
  await expect(card.getByText(/awaiting server confirmation/)).toBeVisible();
  status = 'ACTIVE';
  await page.reload();
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await card.getByRole('button', { name: 'Explore plans' }).click();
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
  await card.getByRole('button', { name: 'Explore plans' }).click();
  await expect(card.getByText('Purchasing is unavailable.')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Subscribe', exact: true })).toHaveCount(0);
});

test('Approved plans show exact Stars and prevent overlapping purchases', async ({ page }) => {
  let active = false;
  let canceled = false;
  let requested = '';
  await page.route('https://telegram.org/js/telegram-web-app.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: 'window.Telegram = { WebApp: { initData: "", initDataUnsafe: {}, ready() {}, openInvoice(url, callback) { callback("pending"); } } };'
  }));
  await page.route('**/app-age/state', route => route.fulfill({ json: { required: false, selfAttestationAllowed: false } }));
  await page.route('**/premium/state', route => route.fulfill({ json: {
    planVersion: 'gpoint-premium-monthly-v1', priceStars: 499, subscriptionPriceStars: active ? 999 : null,
    freeDailyPoints: 50, purchaseAvailable: !active, status: active ? 'ACTIVE' : 'NONE',
    expiresAt: active ? '2027-01-12T00:00:00Z' : null, renewalStatus: canceled ? 'OFF' : 'ON',
    plans: [
      { id: 'premium-monthly-v1', name: 'GPoint Plus', priceStars: 499, dailyPoints: 50, purchaseAvailable: !active },
      { id: 'gpoint-premium-monthly-v1', name: 'GPoint Premium', priceStars: 999, dailyPoints: 100, purchaseAvailable: !active }
    ]
  } }));
  await page.route('**/premium/invoice', async route => {
    requested = (await route.request().postDataJSON()).planVersion;
    await route.fulfill({ json: { invoiceUrl: 'https://t.me/$test', subscriptionId: 'fixture' } });
  });
  await page.route('**/premium/renewal', async route => {
    canceled = (await route.request().postDataJSON()).canceled;
    await route.fulfill({ json: { renewalStatus: 'OFF' } });
  });
  await page.goto('/?e2eUserId=991234569');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  const card = page.getByRole('region', { name: 'GPoint Premium' });
  await card.getByRole('button', { name: 'Explore plans' }).click();
  await expect(card.getByText('~$9.99')).toBeVisible();
  await expect(card.getByText('~$19.99')).toBeVisible();
  await expect(card.getByText('50 messages / day · 30 days')).toBeVisible();
  await expect(card.getByText('100 messages / day · 30 days')).toBeVisible();
  await card.getByRole('button', { name: 'Subscribe · 999 Stars' }).click();
  await expect.poll(() => requested).toBe('gpoint-premium-monthly-v1');
  active = true;
  await page.reload();
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await card.getByRole('button', { name: 'Explore plans' }).click();
  await expect(card.getByRole('button', { name: /Subscribe ·/ })).toHaveCount(0);
  await expect(card.getByText('Payment is in Telegram Stars. The cost of Stars may vary by country and platform.')).toBeVisible();
  await expect(card.getByText(/Auto-renewal:|Paid access until|To change plans/)).toHaveCount(0);
  await card.getByRole('button', { name: 'Cancel renewal' }).click();
  await expect(card.getByRole('button', { name: 'Resume renewal' })).toBeVisible();
});

test('Closing an unpaid invoice leaves both plans available without a pending-payment warning', async ({ page }) => {
  let accepted = false;
  await page.route('https://telegram.org/js/telegram-web-app.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: 'window.Telegram = { WebApp: { initData: "", initDataUnsafe: {}, ready() {}, openInvoice(url, callback) { callback("cancelled"); } } };'
  }));
  await page.route('**/premium/state', route => route.fulfill({ json: {
    planVersion: 'premium-monthly-v1', priceStars: 499, purchaseAvailable: !accepted, status: 'PENDING',
    plans: [
      { id: 'premium-monthly-v1', name: 'GPoint Plus', priceStars: 499, dailyPoints: 50, purchaseAvailable: !accepted },
      { id: 'gpoint-premium-monthly-v1', name: 'GPoint Premium', priceStars: 999, dailyPoints: 100, purchaseAvailable: !accepted }
    ]
  } }));
  await page.route('**/premium/invoice', route => route.fulfill({ json: { invoiceUrl: 'https://t.me/$test', subscriptionId: 'fixture' } }));
  await page.goto('/?e2eUserId=991234570');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  const card = page.getByRole('region', { name: 'GPoint Premium' });
  await card.getByRole('button', { name: 'Explore plans' }).click();
  await card.getByRole('button', { name: 'Subscribe · 499 Stars' }).click();
  await expect(card.getByText('Payment canceled.', { exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Subscribe · 499 Stars' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Subscribe · 999 Stars' })).toBeVisible();
  await expect(card.getByText('Payment pending', { exact: true })).toHaveCount(0);
  accepted = true;
  await page.reload();
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await card.getByRole('button', { name: 'Explore plans' }).click();
  await expect(card.getByText('Payment pending', { exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: /Subscribe ·/ })).toHaveCount(0);
});
