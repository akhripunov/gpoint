import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { createPremiumInvoice, premiumPreCheckout, recordPremiumPayment, recoverPremiumPayments, PREMIUM_PERIOD } from '../src/premium-subscription.js';
import { assertChatAccess, registerVerifiedTelegram } from '../src/user-referral.js';
const url = new URL(process.env.DATABASE_URL ?? 'invalid:');
const canonicalCI = process.env.CI === 'true' && process.env.NODE_ENV === 'test' && url.hostname === '127.0.0.1' &&
  url.pathname === '/gpoint' && url.username === 'gpoint' && url.password === 'gpoint_dev_only';
if (!canonicalCI && (process.env.NODE_ENV !== 'test' || !['localhost','127.0.0.1'].includes(url.hostname) || !url.pathname.endsWith('_test'))) throw new Error('Disposable test DB required');
const admin = canonicalCI ? new PrismaClient({ datasourceUrl: url.toString() }) : null;
const name = 'gpoint_premium_recovery_' + randomUUID().replaceAll('-', '') + '_test';
if (canonicalCI) { const isolated = new URL(url); isolated.pathname = '/' + name; process.env.DATABASE_URL = isolated.toString(); }
Object.assign(process.env, { GPOINT_PREMIUM_TEST_MODE: 'true', GPOINT_PREMIUM_PURCHASE: 'true',
  GPOINT_PREMIUM_ENTITLEMENT: 'true', GPOINT_PREMIUM_ENFORCEMENT: 'true', GPOINT_PREMIUM_PRICE_STARS: '42',
  GPOINT_TELEGRAM_STARS_TEST_MODE: 'true', GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN: 'isolated-test-bot', GPOINT_REFERRAL_TEST_MODE: 'true', GPOINT_TRIAL_TRACKING: 'true' });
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
test('out-of-order proof survives restart; renewal does not duplicate or spend free time', async () => {
  const now = new Date();
  const user = await registerVerifiedTelegram(db, { id }, undefined, now);
  const api = async () => 'https://t.me/$test';
  await assert.rejects(createPremiumInvoice(db, user.id, BigInt(id), now, async () => { throw Error('timeout'); }));
  const invoice = await createPremiumInvoice(db, user.id, BigInt(id), now, api);
  const order = await db.premiumSubscription.findUniqueOrThrow({ where: { id: invoice.subscriptionId } });
  assert.equal(await premiumPreCheckout(db, { id: 'q-'+id, telegramUserId: String(id), invoicePayload: order.invoicePayload, currency: 'USD', totalAmount: 42 }), false);
  assert.equal(await premiumPreCheckout(db, { id: 'q-'+id, telegramUserId: String(id), invoicePayload: order.invoicePayload, currency: 'XTR', totalAmount: 42 }), true);
  const end = Math.floor(now.getTime()/1000) + PREMIUM_PERIOD;
  const first = { invoicePayload: order.invoicePayload, currency: 'XTR', totalAmount: 42, telegramPaymentChargeId: 'first-'+id, subscriptionExpirationDate: end, isFirstRecurring: true, isRecurring: true };
  const renewal = { ...first, telegramPaymentChargeId: 'next-'+id, subscriptionExpirationDate: end + PREMIUM_PERIOD, isFirstRecurring: false };
  await assert.rejects(recordPremiumPayment(db, String(id), { ...first, totalAmount: 41 }, now));
  await assert.rejects(recordPremiumPayment(db, String(id), renewal, new Date(now.getTime() + PREMIUM_PERIOD * 1000)));
  assert.equal((await db.premiumPaymentInbox.findUniqueOrThrow({ where: { chargeId: renewal.telegramPaymentChargeId } })).processedAt, null);
  await recordPremiumPayment(db, String(id), first, now);
  const restarted = new PrismaClient();
  try { await recoverPremiumPayments(restarted, new Date(now.getTime() + PREMIUM_PERIOD * 1000)); } finally { await restarted.$disconnect(); }
  assert.equal(await db.premiumSubscriptionPeriod.count({ where: { subscriptionId: order.id } }), 2);
  assert.equal((await db.userAccessEntitlement.findUniqueOrThrow({ where: { userId: user.id } })).freeSeconds, 259200);
  assert.equal(await assertChatAccess(db, user.id), true);
  assert.equal((await db.userAccessEntitlement.findUniqueOrThrow({ where: { userId: user.id } })).subscriptionEndsAt?.getTime(), (end + PREMIUM_PERIOD)*1000);
  assert.equal((await recordPremiumPayment(db, String(id), renewal, new Date(now.getTime() + PREMIUM_PERIOD * 1000))).status, 'DUPLICATE');
  await assert.rejects(recordPremiumPayment(db, String(id), { ...renewal, telegramPaymentChargeId: 'overlap-'+id }, new Date(now.getTime() + PREMIUM_PERIOD * 1000)));
});

test('delayed payment preserves free time during the verified paid interval', async () => {
  const otherId = id + 1;
  process.env.GPOINT_TELEGRAM_STARS_TEST_USER_IDS = String(id) + ',' + String(otherId);
  const now = new Date();
  const user = await registerVerifiedTelegram(db, { id: otherId }, undefined, now);
  const invoice = await createPremiumInvoice(db, user.id, BigInt(otherId), now, async () => 'https://t.me/$test');
  const order = await db.premiumSubscription.findUniqueOrThrow({ where: { id: invoice.subscriptionId } });
  await premiumPreCheckout(db, { id: 'late-q-'+otherId, telegramUserId: String(otherId), invoicePayload: order.invoicePayload, currency: 'XTR', totalAmount: 42 });
  const end = Math.floor(now.getTime()/1000) + PREMIUM_PERIOD;
  await recordPremiumPayment(db, String(otherId), { invoicePayload: order.invoicePayload, currency: 'XTR', totalAmount: 42,
    telegramPaymentChargeId: 'late-'+otherId, subscriptionExpirationDate: end, isFirstRecurring: true, isRecurring: true }, new Date(now.getTime()+3600000));
  const balance = await db.userAccessEntitlement.findUniqueOrThrow({ where: { userId: user.id } });
  assert.equal(balance.freeSeconds, 259200);
});

test('authorized proof and refund survive disabled purchase, entitlement and pilot allowlist', async () => {
  const other = id + 2, now = new Date();
  process.env.GPOINT_TELEGRAM_STARS_TEST_USER_IDS = String(other);
  const user = await registerVerifiedTelegram(db, { id: other }, undefined, now);
  const invoice = await createPremiumInvoice(db, user.id, BigInt(other), now, async () => 'https://t.me/$test');
  const order = await db.premiumSubscription.findUniqueOrThrow({ where: { id: invoice.subscriptionId } });
  assert.equal(await premiumPreCheckout(db, { id: 'shutdown-'+other, telegramUserId: String(other), invoicePayload: order.invoicePayload, currency: 'XTR', totalAmount: 42 }), true);
  const proof = { invoicePayload: order.invoicePayload, currency: 'XTR', totalAmount: 42, telegramPaymentChargeId: 'shutdown-'+other,
    subscriptionExpirationDate: Math.floor(now.getTime()/1000) + PREMIUM_PERIOD, isFirstRecurring: true, isRecurring: true };
  process.env.GPOINT_PREMIUM_PURCHASE = 'false';
  process.env.GPOINT_PREMIUM_ENTITLEMENT = 'false';
  process.env.GPOINT_TELEGRAM_STARS_TEST_USER_IDS = '';
  try {
    await assert.rejects(createPremiumInvoice(db, user.id, BigInt(other), now, async () => 'https://t.me/$test'));
    assert.equal((await recordPremiumPayment(db, String(other), proof, now)).status, 'PAID');
    assert.equal((await recordPremiumPayment(db, String(other), proof, now)).status, 'DUPLICATE');
    const { refundPremiumPeriod } = await import('../src/premium-subscription.js');
    assert.equal((await refundPremiumPeriod(db, proof.telegramPaymentChargeId, now)).status, 'REFUNDED');
  } finally {
    process.env.GPOINT_PREMIUM_PURCHASE = 'true';
    process.env.GPOINT_PREMIUM_ENTITLEMENT = 'true';
    process.env.GPOINT_TELEGRAM_STARS_TEST_USER_IDS = String(id);
  }
});
