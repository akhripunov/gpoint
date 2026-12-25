import test from 'node:test';
import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { createPremiumInvoice, editPremiumRenewal, premiumPreCheckout, recordPremiumPayment, PREMIUM_PERIOD, purchasePlanPrice } from '../src/premium-subscription.js';
import { PLUS_PLAN, PREMIUM_TIER_PLAN, PRO_PLAN } from '../src/premium-plans.js';
import { pointsSnapshot } from '../src/points-store.js';

const url = new URL(process.env.DATABASE_URL ?? 'invalid:');
const ci = process.env.CI === 'true' && url.hostname === '127.0.0.1' && url.pathname === '/gpoint' &&
  url.username === 'gpoint' && url.password === 'gpoint_dev_only';
if (process.env.NODE_ENV !== 'test' || (!ci && (url.hostname !== '127.0.0.1' || !url.pathname.endsWith('_test'))))
  throw Error('Dedicated local test database required');

test('paid tiers change only after cancellation and expiry, with no duplicate payment or Points', async () => {
  const saved = { ...process.env };
  Object.assign(process.env, { NODE_ENV: 'production', GPOINT_MONETIZATION_ENV: 'production',
    TELEGRAM_BOT_TOKEN: 'synthetic-bot', TELEGRAM_WEBHOOK_SECRET: 'synthetic-secret',
    GPOINT_MONETIZATION_SCOPE: 'all', GPOINT_MONETIZATION_ALL_APPROVED: 'true',
    GPOINT_MONETIZATION_PAYMENTS_APPROVED: 'true', GPOINT_MONETIZATION_ENFORCEMENT_APPROVED: 'true',
    GPOINT_PUBLIC_ACCESS_START_AT: '2020-01-01T00:00:00.000Z', GPOINT_POINTS_ENFORCEMENT: 'true',
    GPOINT_TRIAL_TRACKING: 'true', GPOINT_PREMIUM_ENTITLEMENT: 'true', GPOINT_PREMIUM_ENFORCEMENT: 'true',
    GPOINT_PREMIUM_PURCHASE: 'true', GPOINT_PREMIUM_PRICE_STARS: '499',
    GPOINT_CREATOR_REVENUE_ACCOUNTING: 'true', GPOINT_CREATOR_REVENUE_START_AT: '2020-01-01T00:00:00.000Z',
    GPOINT_PAYMENT_SUPPORT_URL: 'mailto:test@example.org', GPOINT_PAYMENT_TERMS_URL: 'https://example.org/terms',
    GPOINT_PAYMENT_PILOT_PRICING: 'false' });
  const db = new PrismaClient();
  const id = BigInt(randomInt(1000000000, 2000000000));
  const now = new Date();
  const invoices: Record<string, unknown>[] = [];
  const api = async (_method: string, body: Record<string, unknown>) => { invoices.push(body); return 'https://t.me/$test'; };
  try {
    const user = await db.user.create({ data: { telegramUserId: id } });
    assert.equal(purchasePlanPrice(PLUS_PLAN, String(id)), 499);
    assert.equal(purchasePlanPrice(PREMIUM_TIER_PLAN, String(id)), 999);
    assert.equal(purchasePlanPrice(PRO_PLAN, String(id)), null);
    assert.equal((await pointsSnapshot(db, user.id, now)).dailyLimit, 50);
    const plus = await createPremiumInvoice(db, user.id, id, now, api, PLUS_PLAN);
    assert.equal(invoices[0].subscription_period, PREMIUM_PERIOD);
    const order = await db.premiumSubscription.findUniqueOrThrow({ where: { id: plus.subscriptionId } });
    const checkout = { id: randomUUID(), telegramUserId: String(id), invoicePayload: order.invoicePayload, currency: 'XTR', totalAmount: 499 };
    assert.equal(await premiumPreCheckout(db, checkout), true);
    const proof = { invoicePayload: order.invoicePayload, currency: 'XTR', totalAmount: 499,
      telegramPaymentChargeId: randomUUID(), subscriptionExpirationDate: Math.floor(now.getTime()/1000) + PREMIUM_PERIOD,
      isRecurring: true, isFirstRecurring: true };
    assert.equal((await recordPremiumPayment(db, String(id), proof, now)).status, 'PAID');
    assert.equal((await recordPremiumPayment(db, String(id), proof, now)).status, 'DUPLICATE');
    await assert.rejects(createPremiumInvoice(db, user.id, id, now, api, PREMIUM_TIER_PLAN));
    await editPremiumRenewal(db, user.id, true, async () => true, now);
    await assert.rejects(createPremiumInvoice(db, user.id, id, now, api, PREMIUM_TIER_PLAN));
    const later = new Date((proof.subscriptionExpirationDate + 1) * 1000);
    const premium = await createPremiumInvoice(db, user.id, id, later, api, PREMIUM_TIER_PLAN);
    assert.equal((invoices[1].prices as { amount: number }[])[0].amount, 999);
    const next = await db.premiumSubscription.findUniqueOrThrow({ where: { id: premium.subscriptionId } });
    const q = { ...checkout, id: randomUUID(), invoicePayload: next.invoicePayload, totalAmount: 999 };
    assert.equal(await premiumPreCheckout(db, { ...q, totalAmount: 499 }), false);
    assert.equal(await premiumPreCheckout(db, q), true);
    const newProof = { ...proof, invoicePayload: next.invoicePayload, totalAmount: 999, telegramPaymentChargeId: randomUUID(),
      subscriptionExpirationDate: Math.floor(later.getTime()/1000) + PREMIUM_PERIOD };
    assert.equal((await recordPremiumPayment(db, String(id), newProof, later)).status, 'PAID');
    assert.equal((await recordPremiumPayment(db, String(id), newProof, later)).status, 'DUPLICATE');
    assert.equal((await pointsSnapshot(db, user.id, later)).tier, 'premium');
    assert.equal((await pointsSnapshot(db, user.id, later)).dailyLimit, 100);
    assert.equal(await db.premiumFinancialEvent.count({ where: { period: { subscription: { userId: user.id } } } }), 2);
    await assert.rejects(createPremiumInvoice(db, user.id, id, later, api, PLUS_PLAN));
  } finally {
    await db.$disconnect();
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
