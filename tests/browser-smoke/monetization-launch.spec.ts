import { expect, test } from '@playwright/test';
import { installMiniAppBrowserMocks } from './miniapp-mocks';

const cors = { 'access-control-allow-origin': 'http://127.0.0.1:5389', 'access-control-allow-credentials': 'true',
  'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' };

test('only Plus is offered and payment waits for confirmation', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  await page.route('http://127.0.0.1:5399/premium/**', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (new URL(route.request().url()).pathname === '/premium/state') return route.fulfill({ headers: cors, json: {
      status: 'NONE', planVersion: 'premium-monthly-v1', priceStars: 240, purchaseAvailable: true,
      renewalStatus: 'UNKNOWN', plans: [
        { id: 'premium-monthly-v1', name: 'GPoint Plus', priceStars: 240, purchaseAvailable: true },
        { id: 'gpoint-pro-reserved-v1', name: 'GPoint Pro', priceStars: 720, purchaseAvailable: false }
      ] } });
    expect((await route.request().postDataJSON()).planVersion).toBe('premium-monthly-v1');
    return route.fulfill({ headers: cors, json: { invoiceUrl: 'https://t.me/$test', subscriptionId: 'fixture' } });
  });
  await page.goto('/');
  await page.evaluate(() => { (window as any).Telegram.WebApp.openInvoice = (_url: string, callback: (s: string) => void) => callback('paid'); });
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  const card = page.getByRole('region', { name: 'GPoint Premium' });
  await card.getByRole('button', { name: 'Explore Premium' }).click();
  await expect(card.getByRole('button', { name: 'Subscribe', exact: true })).toBeVisible();
  await expect(card.getByText('GPoint Pro')).toHaveCount(0);
  await card.getByRole('button', { name: 'Subscribe', exact: true }).click();
  await expect(card.getByText('Payment awaiting server confirmation.')).toBeVisible();
});

test('payout request uses exact nanostars and refreshes the creator balance', async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  let requested = false;
  const creator = { id: 'fixture', displayName: 'Models Hub', slug: 'models_hub', bio: '', status: 'APPROVED' };
  await page.route('http://127.0.0.1:5399/creator/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const json = path === '/creator/me' ? { creator, creatorRegistered: true, vip: null }
      : path === '/creator/me/dashboard' ? { creator, channel: null, stats: null, importedPosts: [] }
      : path === '/creator/me/telegram-channel' ? { id: 'fixture', title: 'Models Hub', status: 'CONNECTED', publicationMode: 'MINI_APP_AND_WEB', importPaused: false }
      : path === '/creator/me/analytics' ? { followers: 0, posts: 0, activeChats: 0 } : undefined;
    if (json === undefined) return route.fallback();
    return route.fulfill({ headers: cors, json });
  });
  await page.route('http://127.0.0.1:5399/creator/me/earnings', route => route.fulfill({ headers: cors, json: {
    creatorId: 'fixture', screenStatus: 'ready', accounting: { status: 'unavailable', unit: 'XTR', thisMonthStars: null,
      lifetimeStars: null, withdrawableStars: null, historyStatus: 'not_active' }, payments: { status: 'disabled', unit: 'XTR' },
    sources: { conversations: 'coming_soon', paidContent: 'coming_soon', tips: 'coming_soon', referrals: 'coming_soon' },
    payout: { requestsAvailable: true, minimumNanoStars: '1000000000', availableNanoStars: requested ? '7500000000' : '10000000000',
      debtNanoStars: '0', history: requested ? [{ id: 'fixture', amountNanoStars: '2500000000', contractId: 'test', status: 'RESERVED' }] : [] }
  } }));
  await page.route('http://127.0.0.1:5399/creator/me/payouts', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const body = await route.request().postDataJSON();
    expect(body.amountNanoStars).toBe('2500000000');
    expect(body.destination).toBe('0:' + '1'.repeat(64));
    expect(body.confirmedTonMainnet).toBe(true);
    expect(body.requestKey).toMatch(/^[a-f0-9-]{36}$/);
    requested = true;
    return route.fulfill({ headers: cors, json: { id: 'fixture', status: 'RESERVED' } });
  });
  await page.goto('/creator/dashboard');
  await page.getByRole('region', { name: 'Creator Dashboard' }).getByRole('tab', { name: 'Earnings', exact: true }).click();
  await page.getByLabel(/Withdraw funds/).fill('2.5');
  await page.getByLabel('TON wallet address').fill('0:' + '1'.repeat(64));
  await page.getByLabel('I confirm this is my TON mainnet wallet').check();
  await page.getByRole('button', { name: 'Withdraw funds' }).click();
  await expect(page.getByText('Payout requested.')).toBeVisible();
  await expect(page.getByText(/RESERVED/)).toBeVisible();
});
