import test, { before, after } from 'node:test';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { GiftsController } from '../src/gifts.js';
import { CreatorEarningsController } from '../src/creator-earnings.js';
import { TelegramStarsController } from '../src/telegram-stars.js';
import { createVerifiedTelegramProductionSession } from '../src/session.js';
import { telegramIdentityFingerprint } from '../src/monetization-environment.js';
import { createPremiumInvoice, premiumPreCheckout, recordPremiumPayment, refundPremiumPeriod, editPremiumRenewal, premiumInvoiceRequest } from '../src/premium-subscription.js';
import { PRO_PLAN } from '../src/premium-plans.js';
import { initializePublicLaunch } from '../src/public-launch.js';
import { accessState, assertChatAccess, registerVerifiedTelegram } from '../src/user-referral.js';
import { creatorPayoutBalance, reserveCreatorPayout, transitionCreatorPayout } from '../src/creator-payouts.js';

const url = new URL(process.env.DATABASE_URL ?? 'invalid:');
const ci = process.env.CI === 'true' && process.env.NODE_ENV === 'test' && url.hostname === '127.0.0.1' &&
  url.pathname === '/gpoint' && url.username === 'gpoint' && url.password === 'gpoint_dev_only';
if (!ci && (process.env.NODE_ENV !== 'test' || url.hostname !== '127.0.0.1' || !url.pathname.endsWith('_test')))
  throw Error('Dedicated local ME-111 test database required');
const admin = ci ? new PrismaClient({ datasourceUrl: url.toString() }) : null;
const name = 'gpoint_me111_' + randomUUID().replaceAll('-', '') + '_test';
if (ci) { const isolated = new URL(url); isolated.pathname = '/' + name; process.env.DATABASE_URL = isolated.toString(); }
let created = false;
before(() => {
  if (!admin) return;
  return (async () => {
    await admin.$executeRawUnsafe('CREATE DATABASE "' + name + '"'); created = true;
    execFileSync('pnpm', ['--filter','@gpoint/db','exec','prisma','migrate','deploy'], { env: process.env, stdio: 'pipe' });
  })();
});

test('closed one-Star pilot is owner-only, idempotent and refundable after shutdown', async () => {
  const original = { ...process.env }, originalFetch = globalThis.fetch;
  Object.assign(process.env, { NODE_ENV: 'production', GPOINT_PAYMENT_SUPPORT_URL: 'mailto:test@example.org',
    GPOINT_PAYMENT_TERMS_URL: 'https://example.org/terms', GPOINT_MONETIZATION_ENV: 'production',
    TELEGRAM_BOT_TOKEN: 'synthetic-bot', TELEGRAM_WEBHOOK_SECRET: 'synthetic-secret',
    GPOINT_MONETIZATION_SCOPE: 'pilot', GPOINT_MONETIZATION_PAYMENTS_APPROVED: 'true',
    GPOINT_PAYMENT_PILOT_PRICING: 'true', GPOINT_PREMIUM_PURCHASE: 'true', GPOINT_PREMIUM_ENTITLEMENT: 'true',
    GPOINT_PREMIUM_PRICE_STARS: '240', GPOINT_GIFTS_PURCHASE: 'true',
    GPOINT_CREATOR_REVENUE_ACCOUNTING: 'true', GPOINT_CREATOR_REVENUE_START_AT: '2020-01-01T00:00:00.000Z' });
  globalThis.fetch = async input => {
    assert.match(String(input), /^https:\/\/api\.telegram\.org\/botsynthetic-bot\/createInvoiceLink$/);
    return Response.json({ ok: true, result: 'https://t.me/$synthetic' });
  };
  const db = new PrismaClient();
  try {
    const n = BigInt(Date.now()) * 10n + 4n;
    const payer = await db.user.create({ data: { telegramUserId: n } });
    const other = await db.user.create({ data: { telegramUserId: n + 1n } });
    const creator = await db.creator.create({ data: { displayName: 'Synthetic pilot', slug: randomUUID(),
      profile: { create: { status: 'APPROVED' } }, owners: { create: { userId: other.id } } } });
    Object.assign(process.env, { GPOINT_PAYMENT_PILOT_OWNER_ID: n.toString(),
      GPOINT_MONETIZATION_PILOT_IDS: n + ',' + (n + 1n) });
    const headers = { authorization: 'Bearer ' + createVerifiedTelegramProductionSession(payer.id, telegramIdentityFingerprint('synthetic-bot')) };
    const otherHeaders = { authorization: 'Bearer ' + createVerifiedTelegramProductionSession(other.id, telegramIdentityFingerprint('synthetic-bot')) };
    const secret = { 'x-telegram-webhook-secret': 'synthetic-secret' };
    const gifts = new GiftsController(), stars = new TelegramStarsController();
    const catalog = await gifts.catalog(headers);
    assert.deepEqual(catalog.items.map(g => [g.id, g.amountStars]), [['pilot', 1]]);
    await assert.rejects(() => gifts.catalog(otherHeaders));
    await assert.rejects(() => gifts.create(headers, { requestId: randomUUID(), recipientCreatorId: creator.id, giftId: 'rose', source: 'profile' }));
    await assert.rejects(() => createPremiumInvoice(db, other.id, other.telegramUserId, new Date(), async () => 'https://t.me/$synthetic'));
    const sub = await createPremiumInvoice(db, payer.id, n);
    const subscription = await db.premiumSubscription.findUniqueOrThrow({ where: { id: sub.subscriptionId } });
    assert.equal(subscription.priceStars, 1);
    assert.equal(premiumInvoiceRequest(subscription.invoicePayload, 1, subscription.planVersion, true).subscription_period, undefined);
    const sq = { id: 'sub-' + randomUUID(), telegramUserId: n.toString(), currency: 'XTR', totalAmount: 1, invoicePayload: subscription.invoicePayload };
    assert.equal(await premiumPreCheckout(db, { ...sq, totalAmount: 240 }), false);
    assert.equal(await premiumPreCheckout(db, sq), true);
    const bodies = [0, 1].map(() => ({ requestId: randomUUID(), recipientCreatorId: creator.id, giftId: 'pilot', source: 'profile' }));
    const attempts = await Promise.allSettled(bodies.map(body => gifts.create(headers, body)));
    assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
    const index = attempts.findIndex(result => result.status === 'fulfilled');
    const accepted = attempts[index];
    if (accepted.status !== 'fulfilled') throw Error('Pilot gift missing');
    const body = bodies[index], gift = accepted.value;
    assert.equal((await gifts.create(headers, body)).id, gift.id);
    await assert.rejects(() => gifts.create(headers, { ...body, requestId: randomUUID() }));
    const order = await db.giftOrder.findUniqueOrThrow({ where: { id: gift.id }, include: { payment: true } });
    assert.deepEqual([order.amountStars, order.creatorStars, order.platformStars], [1, 1, 0]);
    const gq = { id: 'gift-' + randomUUID(), telegramUserId: n.toString(), currency: 'XTR', totalAmount: 1, invoicePayload: order.payment.invoicePayload };
    assert.deepEqual(await stars.preCheckout(secret, { query: gq }), { ok: true });
    process.env.GPOINT_PAYMENT_PILOT_PRICING = 'false';
    const subProof = { invoicePayload: sq.invoicePayload, currency: 'XTR', totalAmount: 1, telegramPaymentChargeId: 'sub-' + randomUUID(),
    };
    await assert.rejects(recordPremiumPayment(db, n.toString(), { ...subProof, isRecurring: true }));
    assert.equal((await recordPremiumPayment(db, n.toString(), subProof)).status, 'PAID');
    assert.equal((await recordPremiumPayment(db, n.toString(), subProof)).status, 'DUPLICATE');
    await assert.rejects(recordPremiumPayment(db, n.toString(), { ...subProof, telegramPaymentChargeId: 'extra-' + randomUUID() }));
    assert.equal((await db.premiumSubscription.findUniqueOrThrow({ where: { id: subscription.id } })).renewalStatus, 'OFF');
    await assert.rejects(editPremiumRenewal(db, payer.id, false, async () => { throw Error('Must not call Telegram'); }));
    const charge = 'gift-' + randomUUID();
    const proof = { invoicePayload: gq.invoicePayload, currency: 'XTR', totalAmount: 1, telegramPaymentChargeId: charge };
    await stars.successfulPayment(secret, { updateId: 1, telegramUserId: n.toString(), payment: proof });
    await stars.successfulPayment(secret, { updateId: 1, telegramUserId: n.toString(), payment: proof });
    const entries = await db.giftLedgerEntry.findMany({ where: { orderId: gift.id } });
    assert.equal(entries.length, 1); assert.equal(entries[0].amountStars, 1); assert.equal(entries[0].recipientKind, 'CREATOR');
    assert.equal((await stars.reconcileTestTransaction(secret, { transaction: {
      id: charge, date: Math.floor(Date.now()/1000), amount: 1,
      source: { type: 'user', transaction_type: 'invoice_payment', invoice_payload: gq.invoicePayload, user: { id: Number(n) } },
    } })).matched, true);
    const earnings = await new CreatorEarningsController().summary(otherHeaders);
    assert.equal(earnings.productionTips?.lifetimeNanoStars, '1000000000');
    assert.equal(earnings.productionTips?.recent?.[0]?.amountStars, 1);
    assert.equal(earnings.productionTips?.recent?.[0]?.operation, 'CREDIT');
    assert.equal(earnings.payout?.requestsAvailable, false);
    const refund = { id: charge, date: Math.floor(Date.now()/1000), amount: 1, receiver: { type: 'user', transaction_type: 'invoice_payment', user: { id: Number(n) } } };
    assert.equal((await stars.reconcileTestTransaction(secret, { transaction: refund })).matched, true);
    assert.equal((await stars.reconcileTestTransaction(secret, { transaction: refund })).matched, true);
    assert.equal((await db.giftLedgerEntry.findMany({ where: { orderId: gift.id } })).reduce((sum, e) => sum + e.amountStars, 0), 0);
    const reversed = await new CreatorEarningsController().summary(otherHeaders);
    assert.equal(reversed.productionTips?.lifetimeNanoStars, '0');
    assert.ok(reversed.productionTips?.recent?.some(entry => entry.operation === 'REVERSAL'));
    assert.equal((await refundPremiumPeriod(db, subProof.telegramPaymentChargeId)).status, 'REFUNDED');
  } finally {
    await db.$disconnect(); globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key];
    Object.assign(process.env, original);
  }
});
after(async () => {
  if (admin) {
    try { if (created) await admin.$executeRawUnsafe('DROP DATABASE "' + name + '" WITH (FORCE)'); }
    finally { await admin.$disconnect(); }
  }
});

test('simulated production: Plus, gift, reconciled payout, duplicate and refund; Pro stays disabled', async () => {
  const original = { ...process.env }, originalFetch = globalThis.fetch;
  Object.assign(process.env, { NODE_ENV: 'production', GPOINT_PAYMENT_SUPPORT_URL: 'mailto:test@example.org', GPOINT_PAYMENT_TERMS_URL: 'https://example.org/terms', GPOINT_MONETIZATION_ENV: 'production', TELEGRAM_BOT_TOKEN: 'synthetic-bot',
    TELEGRAM_WEBHOOK_SECRET: 'synthetic-secret', GPOINT_MONETIZATION_SCOPE: 'all', GPOINT_MONETIZATION_ALL_APPROVED: 'true',
    GPOINT_CREATOR_REVENUE_ACCOUNTING: 'true', GPOINT_CREATOR_REVENUE_START_AT: '2020-01-01T00:00:00.000Z', GPOINT_MONETIZATION_PAYMENTS_APPROVED: 'true', GPOINT_PREMIUM_PURCHASE: 'true', GPOINT_PREMIUM_ENTITLEMENT: 'true',
    GPOINT_PREMIUM_PRICE_STARS: '499', GPOINT_PUBLIC_ACCESS_START_AT: '2020-01-01T00:00:00.000Z', GPOINT_PRO_PRICE_STARS: '720', GPOINT_PRO_PURCHASE: 'true', GPOINT_POINTS_ENFORCEMENT: 'true',
    GPOINT_PREMIUM_ENFORCEMENT: 'true', GPOINT_TRIAL_TRACKING: 'true', GPOINT_MONETIZATION_ENFORCEMENT_APPROVED: 'true',
    GPOINT_AI_PLUS_DAILY_BUDGET_MICROUSD: '10', GPOINT_AI_PRO_DAILY_BUDGET_MICROUSD: '20', GPOINT_GIFTS_PURCHASE: 'true' });
  globalThis.fetch = async (input) => {
    assert.match(String(input), /^https:\/\/api\.telegram\.org\/botsynthetic-bot\/createInvoiceLink$/);
    return Response.json({ ok: true, result: 'https://t.me/$synthetic' });
  };
  const db = new PrismaClient();
  try {
    const n = BigInt(Date.now()) * 10n;
    const sender = await db.user.create({ data: { telegramUserId: n + 1n } });
    const owner = await db.user.create({ data: { telegramUserId: n + 2n } });
    const creator = await db.creator.create({ data: { displayName: 'Synthetic', slug: randomUUID(),
      profile: { create: { status: 'APPROVED' } }, owners: { create: { userId: owner.id } } } });
    const session = createVerifiedTelegramProductionSession(sender.id, telegramIdentityFingerprint('synthetic-bot'));
    const headers = { authorization: 'Bearer ' + session };
    const secret = { 'x-telegram-webhook-secret': 'synthetic-secret' };
    const gifts = new GiftsController(), stars = new TelegramStarsController();
    const gift = await gifts.create(headers, { requestId: randomUUID(), recipientCreatorId: creator.id, giftId: 'rose', source: 'profile' });
    assert.equal(gift.environment, 'PRODUCTION');
    const order = await db.giftOrder.findUniqueOrThrow({ where: { id: gift.id }, include: { payment: true } });
    const q = { id: 'checkout-' + randomUUID(), telegramUserId: sender.telegramUserId.toString(), currency: 'XTR', totalAmount: 100, invoicePayload: order.payment.invoicePayload };
    assert.deepEqual(await stars.preCheckout(secret, { query: { ...q, totalAmount: 99 } }), { ok: false });
    assert.deepEqual(await stars.preCheckout(secret, { query: q }), { ok: true });
    const charge = 'charge-' + randomUUID();
    const proof = { invoicePayload: q.invoicePayload, currency: 'XTR', totalAmount: 100, telegramPaymentChargeId: charge };
    await Promise.all([stars.successfulPayment(secret, { updateId: 1, telegramUserId: q.telegramUserId, payment: proof }),
      stars.successfulPayment(secret, { updateId: 1, telegramUserId: q.telegramUserId, payment: proof })]);
    assert.equal((await creatorPayoutBalance(db, creator.id)).availableNanoStars, '0');
    const transaction = { id: charge, date: Math.floor(Date.now()/1000), amount: 100,
      source: { type: 'user', transaction_type: 'invoice_payment', invoice_payload: q.invoicePayload, user: { id: Number(sender.telegramUserId) } } };
    assert.equal((await stars.reconcileTestTransaction(secret, { transaction })).matched, true);
    assert.equal((await stars.reconcileTestTransaction(secret, { transaction })).matched, true);
    assert.equal((await creatorPayoutBalance(db, creator.id)).availableNanoStars, '80000000000');
    const contract = { id: 'synthetic-contract', minimum: 1n };
    const results = await Promise.allSettled([
      reserveCreatorPayout(db, creator.id, owner.id, 'request-a', 60000000000n, contract),
      reserveCreatorPayout(db, creator.id, owner.id, 'request-b', 60000000000n, contract)
    ]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    const payout = results.find(r => r.status === 'fulfilled')!;
    if (payout.status !== 'fulfilled') throw Error('No payout');
    await transitionCreatorPayout(db, payout.value.id, 'synthetic-admin', 'PROCESSING', undefined, false, contract.id);
    await transitionCreatorPayout(db, payout.value.id, 'synthetic-admin', 'PAID', 'synthetic-ref-' + randomUUID());
    await assert.rejects(() => transitionCreatorPayout(db, payout.value.id, 'synthetic-admin', 'CANCELLED'));
    const refund = { id: charge, date: Math.floor(Date.now()/1000), amount: 100,
      receiver: { type: 'user', transaction_type: 'invoice_payment', user: { id: Number(sender.telegramUserId) } } };
    assert.equal((await stars.reconcileTestTransaction(secret, { transaction: refund })).matched, true);
    assert.equal((await creatorPayoutBalance(db, creator.id)).debtNanoStars, '60000000000');
    await assert.rejects(() => createPremiumInvoice(db, sender.id, sender.telegramUserId, new Date(), async () => 'https://t.me/$synthetic', PRO_PLAN));
    const invoice = await createPremiumInvoice(db, sender.id, sender.telegramUserId, new Date(), async () => 'https://t.me/$synthetic');
    const sub = await db.premiumSubscription.findUniqueOrThrow({ where: { id: invoice.subscriptionId } });
    assert.equal(sub.priceStars, 499);
    assert.equal(await premiumPreCheckout(db, { ...q, id: 'plus-' + randomUUID(), invoicePayload: sub.invoicePayload, totalAmount: 499 }), true);
    const payment = { invoicePayload: sub.invoicePayload, currency: 'XTR', totalAmount: 499, telegramPaymentChargeId: 'plus-' + randomUUID(),
      subscriptionExpirationDate: Math.floor(Date.now()/1000) + 2592000, isFirstRecurring: true, isRecurring: true };
    assert.equal((await recordPremiumPayment(db, q.telegramUserId, payment)).status, 'PAID');
    assert.equal((await recordPremiumPayment(db, q.telegramUserId, payment)).status, 'DUPLICATE');
  } finally { await db.$disconnect(); globalThis.fetch = originalFetch; process.env = original; }
});

test('public launch grants existing accounts one trial and preserves referral balances', async () => {
  const saved = { ...process.env };
  Object.assign(process.env, { NODE_ENV: 'production', GPOINT_MONETIZATION_ENV: 'production',
    TELEGRAM_BOT_TOKEN: 'synthetic-bot', TELEGRAM_WEBHOOK_SECRET: 'synthetic-secret',
    GPOINT_MONETIZATION_SCOPE: 'all', GPOINT_MONETIZATION_ALL_APPROVED: 'true',
    GPOINT_PUBLIC_ACCESS_START_AT: '2026-01-01T00:00:00.000Z',
    GPOINT_PREMIUM_ENFORCEMENT: 'true', GPOINT_PREMIUM_ENTITLEMENT: 'true',
    GPOINT_TRIAL_TRACKING: 'true', GPOINT_MONETIZATION_ENFORCEMENT_APPROVED: 'true',
    GPOINT_POINTS_ENFORCEMENT: 'true',
    GPOINT_EXISTING_TRANSITION_APPROVED: 'false' });
  const db = new PrismaClient();
  try {
    const n = BigInt(Date.now()) * 10n + 7n;
    const old = await db.user.create({ data: { telegramUserId: n, createdAt: new Date('2025-12-01T00:00:00Z') } });
    const recent = await db.user.create({ data: { telegramUserId: n+1n, createdAt: new Date('2026-02-01T00:00:00Z') } });
    for (const user of [old, recent]) await db.userAccessEntitlement.create({ data: { userId: user.id,
      freeSeconds: 0, accountedAt: new Date('2026-02-01T00:00:00Z') } });
    await db.userAccessEntitlement.update({ where: { userId: old.id }, data: { freeSeconds: 3600, referralSeconds: 3600, accountedAt: new Date() } });
    const now = new Date();
    await Promise.all([registerVerifiedTelegram(db, { id: Number(n) }, undefined, now),
      registerVerifiedTelegram(db, { id: Number(n) }, undefined, now)]);
    const granted = await db.userAccessEntitlement.findUniqueOrThrow({ where: { userId: old.id } });
    assert.equal(granted.freeSeconds, 72 * 3600 + 3600);
    assert.equal(granted.referralSeconds, 3600);
    assert.equal(await db.accessRewardLedger.count({ where: { sourceEventId: 'public-launch-trial:' + old.id } }), 1);
    assert.equal(await assertChatAccess(db, old.id), true);
    await db.userAccessEntitlement.update({ where: { userId: old.id }, data: { freeSeconds: 0, referralSeconds: 0, accountedAt: now } });
    await registerVerifiedTelegram(db, { id: Number(n) }, undefined, now);
    assert.equal(await assertChatAccess(db, old.id), false);
    assert.equal((await accessState(db, recent.id)).status, 'UNAVAILABLE');
    assert.equal(await assertChatAccess(db, recent.id), false);
    await registerVerifiedTelegram(db, { id: Number(n+1n) }, undefined, now);
    assert.equal(await assertChatAccess(db, recent.id), true);
    assert.equal((await accessState(db, recent.id)).status, 'FREE_TRIAL');
    assert.equal(await db.accessRewardLedger.count({ where: { sourceEventId: 'public-launch-trial:' + recent.id } }), 1);
    const fresh = await registerVerifiedTelegram(db, { id: Number(n+3n) }, undefined, now);
    const freshAccess = await db.userAccessEntitlement.findUniqueOrThrow({ where: { userId: fresh.id } });
    assert.equal(freshAccess.freeSeconds, 72 * 3600);
    assert.equal(freshAccess.publicLaunchTrialEvaluatedAt?.getTime(), now.getTime());
    await db.userAccessEntitlement.update({ where: { userId: fresh.id }, data: { freeSeconds: 0, accountedAt: now } });
    await registerVerifiedTelegram(db, { id: Number(n+3n) }, undefined, now);
    assert.equal(await assertChatAccess(db, fresh.id), false);
    const spent = await db.user.create({ data: { telegramUserId: n+4n } });
    await db.userAccessEntitlement.create({ data: { userId: spent.id, freeSeconds: 3600,
      referralSeconds: 3600, accountedAt: new Date(now.getTime() - 7200000) } });
    await registerVerifiedTelegram(db, { id: Number(n+4n) }, undefined, now);
    const spentAccess = await db.userAccessEntitlement.findUniqueOrThrow({ where: { userId: spent.id } });
    assert.equal(spentAccess.freeSeconds, 72 * 3600);
    assert.equal(spentAccess.referralSeconds, 0);
    const paid = await db.user.create({ data: { telegramUserId: n+2n, createdAt: new Date('2025-12-01T00:00:00Z') } });
    const payment = await db.telegramStarsPayment.create({ data: { invoicePayload: 'paid-' + randomUUID(),
      userId: paid.id, payerTelegramUserId: paid.telegramUserId, expectedAmountStars: 499, status: 'PAID' } });
    const sub = await db.premiumSubscription.create({ data: { userId: paid.id, invoicePayload: 'sub-' + randomUUID(),
      planVersion: 'premium-monthly-v1', priceStars: 499, authorizationEnvironment: 'production' } });
    const end = new Date(now.getTime() + 86400000);
    await db.userAccessEntitlement.create({ data: { userId: paid.id, freeSeconds: 1234,
      referralSeconds: 1234, accountedAt: now } });
    await db.premiumSubscriptionPeriod.create({ data: { subscriptionId: sub.id, paymentId: payment.id,
      chargeId: 'charge-' + randomUUID(), startsAt: new Date(now.getTime() - 86400000), endsAt: end } });
    await registerVerifiedTelegram(db, { id: Number(paid.telegramUserId) }, undefined, now);
    const paidAccess = await db.userAccessEntitlement.findUniqueOrThrow({ where: { userId: paid.id } });
    assert.equal(paidAccess.freeSeconds, 1234);
    assert.equal(paidAccess.referralSeconds, 1234);
    assert.equal(paidAccess.subscriptionEndsAt?.getTime(), end.getTime());
    await registerVerifiedTelegram(db, { id: Number(paid.telegramUserId) }, undefined, new Date(end.getTime() + 1000));
    assert.equal((await db.userAccessEntitlement.findUniqueOrThrow({ where: { userId: paid.id } })).freeSeconds, 1234);
    assert.equal(await db.accessRewardLedger.count({ where: { sourceEventId: 'public-launch-trial:' + paid.id } }), 0);
    assert.equal((await db.premiumSubscriptionPeriod.findFirstOrThrow({ where: { subscriptionId: sub.id } })).endsAt.getTime(), end.getTime());
  } finally {
    await db.$disconnect();
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test('public activation stores one database boundary across concurrent starts and restarts', async () => {
  const db = new PrismaClient();
  const id = 'gpoint:public-launch:v1';
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'production', GPOINT_MONETIZATION_ENV: 'production',
    TELEGRAM_BOT_TOKEN: 'synthetic', TELEGRAM_WEBHOOK_SECRET: 'synthetic',
    GPOINT_PAYMENT_SUPPORT_URL: 'mailto:test@example.org', GPOINT_PAYMENT_TERMS_URL: 'https://example.org/terms',
    GPOINT_MONETIZATION_SCOPE: 'all', GPOINT_MONETIZATION_ALL_APPROVED: 'true',
    GPOINT_MONETIZATION_PAYMENTS_APPROVED: 'true', GPOINT_MONETIZATION_ENFORCEMENT_APPROVED: 'true',
    GPOINT_PUBLIC_LAUNCH_ACTIVATE: 'true', GPOINT_PREMIUM_PRICE_STARS: '499',
    GPOINT_PREMIUM_PURCHASE: 'true', GPOINT_PREMIUM_ENTITLEMENT: 'true', GPOINT_PREMIUM_ENFORCEMENT: 'true',
    GPOINT_POINTS_ENFORCEMENT: 'true', GPOINT_TRIAL_TRACKING: 'true', GPOINT_GIFTS_PURCHASE: 'true',
    GPOINT_CREATOR_REVENUE_ACCOUNTING: 'true', GPOINT_REFERRAL_AVAILABLE: 'true',
    GPOINT_REFERRAL_ATTRIBUTION: 'true', GPOINT_REFERRAL_REWARDS: 'true',
    GPOINT_CREATOR_REFERRALS_ENABLED: 'true', GPOINT_AI_ACCESS_ENFORCEMENT: 'true',
    GPOINT_CONVERSATIONS_REVENUE_EVENTS: 'true', GPOINT_PAYMENT_PILOT_PRICING: 'false',
    GPOINT_PRO_PURCHASE: 'false', GPOINT_PAYOUT_REQUESTS: 'false'
  };
  let owned = false;
  try {
    assert.equal(await db.productEvent.findUnique({ where: { id } }), null, 'isolated test database required');
    owned = true;
    const copies = Array.from({ length: 5 }, () => ({ ...env }));
    await Promise.all(copies.map(copy => initializePublicLaunch(db, copy)));
    const row = await db.productEvent.findUniqueOrThrow({ where: { id } });
    for (const copy of copies) {
      assert.equal(copy.GPOINT_PUBLIC_ACCESS_START_AT, row.createdAt.toISOString());
      assert.equal(copy.GPOINT_CREATOR_REVENUE_START_AT, row.createdAt.toISOString());
    }
    await initializePublicLaunch(db, env);
    assert.equal(env.GPOINT_PUBLIC_ACCESS_START_AT, row.createdAt.toISOString());
    assert.equal(await db.productEvent.count({ where: { id } }), 1);
  } finally {
    try { if (owned) await db.productEvent.deleteMany({ where: { id, eventType: 'PUBLIC_MONETIZATION_ACTIVATED' } }); }
    finally { await db.$disconnect(); }
  }
});
