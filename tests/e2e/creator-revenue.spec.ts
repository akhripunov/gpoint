import { test, expect } from './test';
import { creatorPage } from './helpers';

test('creator sees confirmed production gift and reversal in recent activity', async ({ page }) => {
  await page.route('**/creator/me/earnings', route => route.fulfill({ json: {
    creatorId: 'fixture', screenStatus: 'ready',
    accounting: { status: 'unavailable', unit: 'XTR', thisMonthStars: null, lifetimeStars: null, withdrawableStars: null, historyStatus: 'not_active' },
    payments: { status: 'disabled', unit: 'XTR' },
    sources: { conversations: 'coming_soon', paidContent: 'coming_soon', tips: 'coming_soon', referrals: 'coming_soon' },
    productionTips: { lifetimeNanoStars: '0', recent: [
      { id: 'refund', operation: 'REVERSAL', amountStars: -80, occurredAt: '2026-12-02T00:00:00.000Z' },
      { id: 'credit', operation: 'CREDIT', amountStars: 80, occurredAt: '2026-12-01T00:00:00.000Z' },
    ] },
  } }));
  await creatorPage(page, 'creator-gift-history-fixture');
  await page.getByRole('region', { name: 'Creator Dashboard' }).getByRole('tab', { name: 'Earnings', exact: true }).click();
  const recent = page.getByRole('region', { name: 'Recent transactions' });
  await expect(recent).toContainText('Gift refund');
  await expect(recent).toContainText('-80');
  await expect(recent).toContainText('80');
  await expect(recent).not.toContainText('Test');
});

test('creator sees ledger-backed conversation amounts and adjustments', async ({ page }) => {
  // Browser-only fixture. The production API never returns synthetic amounts.
  await page.route('**/creator/me/earnings', route => route.fulfill({ json: {
    creatorId: 'fixture', screenStatus: 'ready', accounting: { status: 'unavailable', unit: 'XTR', thisMonthStars: null,
      lifetimeStars: null, withdrawableStars: null, historyStatus: 'not_active' }, payments: { status: 'disabled', unit: 'XTR' },
    sources: { conversations: 'coming_soon', paidContent: 'coming_soon', tips: 'coming_soon', referrals: 'coming_soon' },
    conversationRevenue: { estimatedNanoStars: '28800000000', confirmedNanoStars: '14400000000', adjustmentsNanoStars: '-2400000000',
      balanceNanoStars: '12000000000', history: [{ periodId: 'fixture', kind: 'CREATOR_REVERSAL', amountNanoStars: '-2400000000', occurredAt: '2026-12-01T00:00:00.000Z' }] }
  } }));
  await creatorPage(page, 'creator-revenue-fixture');
  const dashboard = page.getByRole('region', { name: 'Creator Dashboard' });
  await dashboard.getByRole('tab', { name: 'Earnings', exact: true }).click();
  await expect(page.getByLabel('Confirmed conversation earnings')).toHaveText('12');
  await page.getByRole('button', { name: 'Conversations, open earnings details' }).click();
  await expect(page.getByRole('region', { name: 'Revenue ledger summary' })).toContainText('Adjustments-2.4');
  await expect(page.getByLabel('Estimated earnings')).toContainText('28.8');
  await expect(page.getByRole('region', { name: 'Earnings history' })).toContainText('Adjustment');
  await page.getByRole('button', { name: 'Back to revenue sources' }).click();
  await expect(page.getByRole('button', { name: 'Conversations, open earnings details' })).toBeVisible();
});
