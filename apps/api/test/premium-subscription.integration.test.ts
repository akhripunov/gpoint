import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { randomInt, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createPremiumInvoice, premiumPreCheckout, recordPremiumPayment, refundPremiumPeriod, requestPremiumRefund, editPremiumRenewal, PREMIUM_PERIOD } from '../src/premium-subscription.js';
import { registerVerifiedTelegram, accessState } from '../src/user-referral.js';
const url = new URL(process.env.DATABASE_URL ?? 'invalid:');
const canonicalCI = process.env.CI === 'true' && process.env.NODE_ENV === 'test' && url.hostname === '127.0.0.1' &&
  url.pathname === '/gpoint' && url.username === 'gpoint' && url.password === 'gpoint_dev_only';
if (!canonicalCI && (process.env.NODE_ENV !== 'test' || !['localhost','127.0.0.1'].includes(url.hostname) || !url.pathname.endsWith('_test'))) throw new Error('Disposable test DB required');
const admin = canonicalCI ? new PrismaClient({ datasourceUrl: url.toString() }) : null;
const name = 'gpoint_premium_' + randomUUID().replaceAll('-', '') + '_test';
if (canonicalCI) { const isolated = new URL(url); isolated.pathname = '/' + name; process.env.DATABASE_URL = isolated.toString(); }
Object.assign(process.env, { GPOINT_PREMIUM_TEST_MODE: 'true', GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN: 'isolated-test-bot', GPOINT_PREMIUM_PURCHASE: 'true',
  GPOINT_PREMIUM_ENTITLEMENT: 'true', GPOINT_PREMIUM_ENFORCEMENT: 'true', GPOINT_PREMIUM_PRICE_STARS: '42',
  GPOINT_TELEGRAM_STARS_TEST_MODE: 'true', GPOINT_REFERRAL_TEST_MODE: 'true', GPOINT_TRIAL_TRACKING: 'true' });
const id = randomInt(1000000000, 2000000000);
process.env.GPOINT_TELEGRAM_STARS_TEST_USER_IDS = String(id);
const db = new PrismaClient();
let created = false;
before(async () => {
  if (!admin) return;
  await admin.$executeRawUnsafe('CREATE DATABASE "' + name + '"'); created = true;
  execFileSync('pnpm', ['--filter', '@gpoint/db', 'exec', 'prisma', 'migrate', 'deploy'], { env: process.env, stdio: 'pipe' });
});
after(async () => {
  await db.$disconnect();
  if (admin) { try { if (created) await admin.$executeRawUnsafe('DROP DATABASE "' + name + '" WITH (FORCE)'); } finally { await admin.$disconnect(); } }
});
test('switching an unaccepted invoice invalidates the old payload and protects an accepted checkout', async () => {
  const payer = randomInt(1000000000, 2000000000);
  process.env.GPOINT_TELEGRAM_STARS_TEST_USER_IDS = String(payer);
  try {
    const now = new Date();
    const user = await registerVerifiedTelegram(db, { id: payer }, undefined, now);
    const api = async () => 'https://t.me/$test';
    const first = await createPremiumInvoice(db, user.id, BigInt(payer), now, api);
    const old = await db.premiumSubscription.findUniqueOrThrow({ where: { id: first.subscriptionId } });
    const second = await createPremiumInvoice(db, user.id, BigInt(payer), now, api, 'gpoint-premium-monthly-v1');
    const next = await db.premiumSubscription.findUniqueOrThrow({ where: { id: second.subscriptionId } });
    assert.notEqual(old.id, next.id);
    assert.equal((await db.premiumSubscription.findUniqueOrThrow({ where: { id: old.id } })).status, 'EXPIRED');
    const query = { id: 'switch-' + payer, telegramUserId: String(payer), invoicePayload: old.invoicePayload, currency: 'XTR', totalAmount: old.priceStars };
    assert.equal(await premiumPreCheckout(db, query), false);
    assert.equal(await premiumPreCheckout(db, { ...query, invoicePayload: next.invoicePayload, totalAmount: next.priceStars }), true);
    await assert.rejects(() => createPremiumInvoice(db, user.id, BigInt(payer), now, api));
    assert.equal(await db.telegramStarsPayment.count({ where: { userId: user.id } }), 1);
  } finally { process.env.GPOINT_TELEGRAM_STARS_TEST_USER_IDS = String(id); }
});
test('purchase, duplicate, renewal, cancellation, refund preserve free access', async () => {
  const now = new Date();
  const user = await registerVerifiedTelegram(db, { id }, undefined, now);
  const api = async () => 'https://t.me/$test';
  const invoices = await Promise.allSettled([createPremiumInvoice(db, user.id, BigInt(id), now, api), createPremiumInvoice(db, user.id, BigInt(id), now, api)]);
  assert.equal(invoices.filter(x => x.status === 'fulfilled').length, 2);
  assert.equal(await db.premiumSubscription.count({ where: { userId: user.id } }), 1);
  const order = await db.premiumSubscription.findFirstOrThrow({ where: { userId: user.id } });
  const resumed = await createPremiumInvoice(db, user.id, BigInt(id), now, api);
  assert.equal(resumed.subscriptionId, order.id);
  await assert.rejects(() => createPremiumInvoice(db, user.id, BigInt(id), now, api, 'invalid-plan'));
  assert.equal(await db.premiumSubscription.count({ where: { userId: user.id } }), 1);
  const q = { id: 'query-' + id, telegramUserId: String(id), invoicePayload: order.invoicePayload, currency: 'XTR', totalAmount: 42 };
  assert.equal(await premiumPreCheckout(db, { ...q, totalAmount: 41 }), false);
  assert.equal(await premiumPreCheckout(db, { ...q, telegramUserId: '1' }), false);
  assert.equal(await premiumPreCheckout(db, q), true);
  assert.equal(await premiumPreCheckout(db, q), true);
  const proof = { invoicePayload: order.invoicePayload, currency: 'XTR', totalAmount: 42, telegramPaymentChargeId: 'charge-' + id,
    subscriptionExpirationDate: Math.floor(now.getTime()/1000) + PREMIUM_PERIOD, isFirstRecurring: true, isRecurring: true };
  await assert.rejects(recordPremiumPayment(db, '1', proof, now));
  assert.equal((await recordPremiumPayment(db, String(id), proof, now)).status, 'PAID');
  assert.equal((await recordPremiumPayment(db, String(id), proof, now)).status, 'DUPLICATE');
  await assert.rejects(() => editPremiumRenewal(db, user.id, true, async () => false, now));
  assert.equal((await db.premiumSubscription.findUniqueOrThrow({ where: { id: order.id } })).renewalStatus, 'ON');
  await editPremiumRenewal(db, user.id, true, async () => true, now);
  const access = await accessState(db, user.id, new Date(now.getTime()+3600000));
  assert.equal('remainingFreeSeconds' in access && access.remainingFreeSeconds, 259200);
  await editPremiumRenewal(db, user.id, false, async () => true, now);
  const next = { ...proof, telegramPaymentChargeId: 'renew-' + id, subscriptionExpirationDate: proof.subscriptionExpirationDate + PREMIUM_PERIOD, isFirstRecurring: false };
  assert.equal((await recordPremiumPayment(db, String(id), next, new Date(now.getTime()+PREMIUM_PERIOD*1000))).status, 'PAID');
  assert.equal((await requestPremiumRefund(db, proof.telegramPaymentChargeId, async (payer, charge) => {
    assert.equal(payer, id); assert.equal(charge, proof.telegramPaymentChargeId); return true;
  })).status, 'REFUNDED');
  assert.equal((await refundPremiumPeriod(db, proof.telegramPaymentChargeId, new Date(now.getTime()+PREMIUM_PERIOD*1000))).status, 'DUPLICATE');
  assert.equal(await db.premiumFinancialEvent.count({ where: { period: { subscriptionId: order.id } } }), 3);
  assert.equal((await db.userAccessEntitlement.findUniqueOrThrow({ where: { userId: user.id } })).freeSeconds, 259200);
});
