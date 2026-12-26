import test, { before, after } from 'node:test';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createHmac, randomInt, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { AuthController } from '../src/core-v2.js';
import { CreatorReferralController, creatorReferralHistory, creatorReferralSummary, reconcileCreatorReferral } from '../src/creator-referrals.js';
import { creatorPayoutBalance, reserveCreatorPayout } from '../src/creator-payouts.js';
import { GiftsController } from '../src/gifts.js';
import { TelegramStarsController } from '../src/telegram-stars.js';
import { createVerifiedTelegramProductionSession } from '../src/session.js';
import { telegramIdentityFingerprint } from '../src/monetization-environment.js';
import { referralSummary, recordCompletedExchange } from '../src/user-referral.js';
import { stageRevenueExchange, completeRevenueExchange, recordRevenueReceipt, closeRevenuePeriod } from '../src/creator-revenue.js';
import { refundPremiumPeriod } from '../src/premium-subscription.js';

const url = new URL(process.env.DATABASE_URL ?? 'invalid:');
const ci = process.env.CI === 'true' && process.env.NODE_ENV === 'test' && url.hostname === '127.0.0.1' &&
  url.pathname === '/gpoint' && url.username === 'gpoint' && url.password === 'gpoint_dev_only';
if (!ci && (process.env.NODE_ENV !== 'test' || url.hostname !== '127.0.0.1' || !url.pathname.endsWith('_test')))
  throw Error('Dedicated local ME-111 test database required');
const admin = ci ? new PrismaClient({ datasourceUrl: url.toString() }) : null;
const name = 'gpoint_creator_ref_' + randomUUID().replaceAll('-', '') + '_test';
if (ci) { const isolated = new URL(url); isolated.pathname = '/' + name; process.env.DATABASE_URL = isolated.toString(); }
const db = new PrismaClient();
let created = false;
before(async () => {
  if (!admin) return;
  await admin.$executeRawUnsafe('CREATE DATABASE "' + name + '"'); created = true;
  execFileSync('pnpm', ['--filter','@gpoint/db','exec','prisma','migrate','deploy'], { env: process.env, stdio: 'pipe' });
});
after(async () => {
  await db.$disconnect();
  if (admin) {
    try { if (created) await admin.$executeRawUnsafe('DROP DATABASE "' + name + '" WITH (FORCE)'); }
    finally { await admin.$disconnect(); }
  }
});
function signed(id: number, start?: string) {
  const values: Record<string, string> = { auth_date: String(Math.floor(Date.now()/1000)), user: JSON.stringify({ id, first_name: 'Synthetic' }) };
  if (start) values.start_param = start;
  const check = Object.entries(values).sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => k + '=' + v).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update('synthetic-bot').digest();
  return new URLSearchParams({ ...values, hash: createHmac('sha256', secret).update(check).digest('hex') }).toString();
}
test('signed registration, approval, confirmed gifts, duplicate reconciliation, payout and refund', async () => {
  const original = { ...process.env }, originalFetch = globalThis.fetch;
  Object.assign(process.env, { NODE_ENV: 'production', GPOINT_MONETIZATION_ENV: 'production', TELEGRAM_BOT_TOKEN: 'synthetic-bot',
    TELEGRAM_WEBHOOK_SECRET: 'synthetic-secret', TELEGRAM_BOT_USERNAME: 'gpoint_test_bot',
    GPOINT_MONETIZATION_SCOPE: 'all', GPOINT_MONETIZATION_ALL_APPROVED: 'true', GPOINT_CREATOR_REFERRALS_ENABLED: 'true',
    GPOINT_MONETIZATION_PAYMENTS_APPROVED: 'true', GPOINT_GIFTS_PURCHASE: 'true',
    GPOINT_PAYMENT_SUPPORT_URL: 'mailto:test@example.org', GPOINT_PAYMENT_TERMS_URL: 'https://example.org/terms',
    GPOINT_REFERRAL_TEST_MODE: 'false', GPOINT_TELEGRAM_STARS_TEST_MODE: 'false', GPOINT_PREMIUM_TEST_MODE: 'false' });
  globalThis.fetch = async () => Response.json({ ok: true, result: 'https://t.me/$synthetic' });
  try {
    const n = Math.floor(Date.now()/1000) * 100 + Math.floor(Math.random()*20);
    const owner = await db.user.create({ data: { telegramUserId: BigInt(n) } });
    const creator = await db.creator.create({ data: { displayName: 'Inviter', slug: randomUUID(),
      profile: { create: { status: 'APPROVED' } }, owners: { create: { userId: owner.id } } } });
    const ownerToken = createVerifiedTelegramProductionSession(owner.id, telegramIdentityFingerprint('synthetic-bot'));
    const controller = new CreatorReferralController();
    const summary = await controller.summary({ authorization: 'Bearer ' + ownerToken });
    assert.ok(summary.link);
    assert.deepEqual(await controller.history({ authorization: 'Bearer ' + ownerToken }), { items: [], nextCursor: null });
    await assert.rejects(() => controller.history({ authorization: 'Bearer invalid' }));
    const start = new URL(summary.link!).searchParams.get('startapp')!;
    const auth = new AuthController();
    await assert.rejects(() => auth.auth({}, { initData: signed(n+1, start).replace(/hash=[a-f0-9]+/, 'hash=00') }));
    await auth.auth({}, { initData: signed(n+1, start) });
    await auth.auth({}, { initData: signed(n+1, start) });
    await auth.auth({}, { initData: signed(n, start) });
    const referred = await db.user.findUniqueOrThrow({ where: { telegramUserId: BigInt(n+1) } });
    const attrs = await db.$queryRaw<{ id: string; referredCreatorId: string | null }[]>`SELECT id, "referredCreatorId" FROM "CreatorReferralAttribution" WHERE "referredUserId" = ${referred.id}`;
    assert.equal(attrs.length, 1);
    assert.equal((await creatorReferralSummary(db, creator.id, 'PRODUCTION')).active, 0);
    const target = await db.creator.create({ data: { displayName: 'Referred', slug: randomUUID(),
      profile: { create: { status: 'APPROVED' } }, owners: { create: { userId: referred.id } } } });
    const payer = await db.user.create({ data: { telegramUserId: BigInt(n+2) } });
    const token = createVerifiedTelegramProductionSession(payer.id, telegramIdentityFingerprint('synthetic-bot'));
    const gift = await new GiftsController().create({ authorization: 'Bearer ' + token },
      { requestId: randomUUID(), recipientCreatorId: target.id, giftId: 'rose', source: 'profile' });
    const order = await db.giftOrder.findUniqueOrThrow({ where: { id: gift.id }, include: { payment: true } });
    const stars = new TelegramStarsController(), secret = { 'x-telegram-webhook-secret': 'synthetic-secret' };
    const charge = 'charge-' + randomUUID();
    assert.deepEqual(await stars.preCheckout(secret, { query: { id: 'checkout-' + randomUUID(),
      telegramUserId: payer.telegramUserId.toString(), currency: 'XTR', totalAmount: 100, invoicePayload: order.payment.invoicePayload } }), { ok: true });
    await stars.successfulPayment(secret, { updateId: 1, telegramUserId: payer.telegramUserId.toString(),
      payment: { invoicePayload: order.payment.invoicePayload, currency: 'XTR', totalAmount: 100, telegramPaymentChargeId: charge } });
    assert.equal((await creatorPayoutBalance(db, creator.id)).availableNanoStars, '0');
    const transaction = { id: charge, date: Math.floor(Date.now()/1000), amount: 100,
      source: { type: 'user', transaction_type: 'invoice_payment', invoice_payload: order.payment.invoicePayload, user: { id: Number(payer.telegramUserId) } } };
    assert.equal((await stars.reconcileTestTransaction(secret, { transaction })).matched, true);
    assert.equal((await stars.reconcileTestTransaction(secret, { transaction })).matched, true);
    await Promise.all(Array.from({ length: 3 }, () => creatorReferralSummary(db, creator.id, 'PRODUCTION')));
    const commissions = await db.$queryRaw<{ amountNano: bigint; platformAmountNano: bigint }[]>`SELECT "amountNano", "platformAmountNano" FROM "CreatorReferralCommission" WHERE "attributionId" = ${attrs[0]!.id}`;
    assert.deepEqual(commissions, [{ amountNano: 4_000_000_000n, platformAmountNano: -4_000_000_000n }]);
    assert.equal((await creatorPayoutBalance(db, creator.id)).availableNanoStars, '4000000000');
    await reserveCreatorPayout(db, creator.id, owner.id, 'referral-payout', 2_000_000_000n, { id: 'synthetic', minimum: 1n });
    const refund = { id: charge, date: Math.floor(Date.now()/1000), amount: 100,
      receiver: { type: 'user', transaction_type: 'invoice_payment', user: { id: Number(payer.telegramUserId) } } };
    assert.equal((await stars.reconcileTestTransaction(secret, { transaction: refund })).matched, true);
    assert.equal((await stars.reconcileTestTransaction(secret, { transaction: refund })).matched, true);
    assert.equal((await creatorPayoutBalance(db, creator.id)).debtNanoStars, '2000000000');
    const final = await creatorReferralSummary(db, creator.id, 'PRODUCTION');
    assert.equal(final.earnedNanoStars, '0'); assert.equal(final.active, 1); assert.equal(final.history.length, 2);
    await assert.rejects(db.$executeRaw`UPDATE "CreatorReferralCommission" SET "amountNano" = 1 WHERE "attributionId" = ${attrs[0]!.id}`);
    await assert.rejects(() => controller.summary({ authorization: 'Bearer invalid' }));
    await db.$transaction(tx => reconcileCreatorReferral(tx, attrs[0]!.id));
    Object.assign(process.env, { GPOINT_CREATOR_REVENUE_ACCOUNTING: 'true', GPOINT_CREATOR_REVENUE_START_AT: '2020-01-01T00:00:00.000Z' });
    const now = new Date(), end = new Date(now.getTime() + 60_000), key = randomUUID();
    const payment = await db.telegramStarsPayment.create({ data: { invoicePayload: 'premium_' + key, userId: payer.id,
      payerTelegramUserId: payer.telegramUserId, expectedAmountStars: 240, status: 'PAID' } });
    const subscription = await db.premiumSubscription.create({ data: { userId: payer.id, invoicePayload: 'premium_' + key,
      planVersion: 'premium-monthly-v1', priceStars: 240, authorizationEnvironment: 'production',
      authorizationBotFingerprint: telegramIdentityFingerprint('synthetic-bot') } });
    const period = await db.premiumSubscriptionPeriod.create({ data: { subscriptionId: subscription.id, paymentId: payment.id,
      chargeId: key, startsAt: new Date(now.getTime() - 60_000), endsAt: end } });
    await recordRevenueReceipt(db, period.id, 240, 0, 0n);
    assert.equal(await stageRevenueExchange(db, payer.id, target.id, 'session', 'message', now), true);
    await completeRevenueExchange(db, payer.id, target.id, 'session', 'message', 'response', now);
    await closeRevenuePeriod(db, period.id, end);
    assert.equal((await creatorReferralSummary(db, creator.id, 'PRODUCTION')).earnedNanoStars, '2400000000');
    await refundPremiumPeriod(db, key, end);
    assert.equal((await creatorReferralSummary(db, creator.id, 'PRODUCTION')).earnedNanoStars, '0');
    await db.creatorOwner.create({ data: { creatorId: target.id, userId: owner.id } });
    const sharedGift = await new GiftsController().create({ authorization: 'Bearer ' + token },
      { requestId: randomUUID(), recipientCreatorId: target.id, giftId: 'rose', source: 'profile' });
    const sharedOrder = await db.giftOrder.findUniqueOrThrow({ where: { id: sharedGift.id }, include: { payment: true } });
    await stars.preCheckout(secret, { query: { id: 'checkout-' + randomUUID(), telegramUserId: payer.telegramUserId.toString(),
      currency: 'XTR', totalAmount: 100, invoicePayload: sharedOrder.payment.invoicePayload } });
    const sharedCharge = 'charge-' + randomUUID();
    await stars.successfulPayment(secret, { updateId: 2, telegramUserId: payer.telegramUserId.toString(),
      payment: { invoicePayload: sharedOrder.payment.invoicePayload, currency: 'XTR', totalAmount: 100, telegramPaymentChargeId: sharedCharge } });
    await stars.reconcileTestTransaction(secret, { transaction: { id: sharedCharge, date: Math.floor(Date.now()/1000), amount: 100,
      source: { type: 'user', transaction_type: 'invoice_payment', invoice_payload: sharedOrder.payment.invoicePayload, user: { id: Number(payer.telegramUserId) } } } });
    assert.equal((await creatorReferralSummary(db, creator.id, 'PRODUCTION')).earnedNanoStars, '0');
  } finally { globalThis.fetch = originalFetch; process.env = original; }
});

test('creator referral history pages immutable entries without gaps or cross-owner exposure', async () => {
  const base = randomInt(1_000_000_000, 1_900_000_000);
  const inviter = await db.creator.create({ data: { displayName: 'Audit inviter', slug: randomUUID() } });
  const other = await db.creator.create({ data: { displayName: 'Other inviter', slug: randomUUID() } });
  const users = await Promise.all([0, 1, 2].map(n => db.user.create({ data: { telegramUserId: BigInt(base + n) } })));
  const attrs = await Promise.all([
    db.creatorReferralAttribution.create({ data: { id: randomUUID(), inviterCreatorId: inviter.id, referredUserId: users[0]!.id, environment: 'TEST' } }),
    db.creatorReferralAttribution.create({ data: { id: randomUUID(), inviterCreatorId: inviter.id, referredUserId: users[1]!.id, environment: 'PRODUCTION' } }),
    db.creatorReferralAttribution.create({ data: { id: randomUUID(), inviterCreatorId: other.id, referredUserId: users[2]!.id, environment: 'TEST' } }),
  ]);
  const at = new Date('2026-12-01T00:00:00.000Z');
  await db.creatorReferralCommission.createMany({ data: Array.from({ length: 57 }, (_, i) => ({
    id: randomUUID(), attributionId: attrs[i < 55 ? 0 : i - 54]!.id, sourceKey: 'audit:' + randomUUID(),
    amountNano: 1n, platformAmountNano: -1n, createdAt: at,
  })) });
  const first = await creatorReferralHistory(db, inviter.id, 'TEST');
  assert.equal(first.items.length, 50); assert.ok(first.nextCursor);
  const second = await creatorReferralHistory(db, inviter.id, 'TEST', first.nextCursor!);
  assert.equal(second.items.length, 5); assert.equal(second.nextCursor, null);
  assert.equal(new Set([...first.items, ...second.items].map(x => x.id)).size, 55);
  assert.equal((await creatorReferralHistory(db, inviter.id, 'PRODUCTION')).items.length, 1);
  assert.equal((await creatorReferralHistory(db, other.id, 'TEST', first.nextCursor!)).items.every(x =>
    ![...first.items, ...second.items].some(y => x.id === y.id)), true);
  await assert.rejects(() => creatorReferralHistory(db, inviter.id, 'TEST', 'invalid'),
    (e: unknown) => !!e && typeof e === 'object' && 'getStatus' in e && (e as { getStatus(): number }).getStatus() === 400);
});

test('signed user invitation grants one trial and one qualified access reward', async () => {
  const original = { ...process.env };
  Object.assign(process.env, { NODE_ENV: 'production', GPOINT_MONETIZATION_ENV: 'production', TELEGRAM_BOT_TOKEN: 'synthetic-bot',
    TELEGRAM_WEBHOOK_SECRET: 'synthetic-secret', TELEGRAM_BOT_USERNAME: 'gpoint_test_bot', GPOINT_MONETIZATION_SCOPE: 'all',
    GPOINT_MONETIZATION_ALL_APPROVED: 'true', GPOINT_REFERRAL_AVAILABLE: 'true', GPOINT_TRIAL_TRACKING: 'true',
    GPOINT_REFERRAL_ATTRIBUTION: 'true', GPOINT_REFERRAL_REWARDS: 'true', GPOINT_CREATOR_REFERRALS_ENABLED: 'false',
    GPOINT_REFERRAL_TEST_MODE: 'false', GPOINT_TELEGRAM_STARS_TEST_MODE: 'false', GPOINT_PREMIUM_TEST_MODE: 'false' });
  try {
    const n = Math.floor(Date.now()/1000) * 100 + 50 + Math.floor(Math.random()*20), auth = new AuthController();
    await auth.auth({}, { initData: signed(n) });
    const inviter = await db.user.findUniqueOrThrow({ where: { telegramUserId: BigInt(n) } });
    const summary = await referralSummary(db, inviter.id);
    assert.ok(summary.link);
    const start = new URL(summary.link!).searchParams.get('startapp')!;
    await auth.auth({}, { initData: signed(n+1, start) });
    await auth.auth({}, { initData: signed(n+1, start) });
    const friend = await db.user.findUniqueOrThrow({ where: { telegramUserId: BigInt(n+1) } });
    assert.equal(await db.userAccessEntitlement.count({ where: { userId: friend.id } }), 1);
    const referral = await db.userReferral.findUniqueOrThrow({ where: { referredId: friend.id } });
    const now = Date.now();
    for (let i=0;i<5;i++) await recordCompletedExchange(db, friend.id, 'm'+i, 'r'+i, new Date(now+i*3600000));
    await recordCompletedExchange(db, friend.id, 'm5', 'r5', new Date(now+86400000));
    await recordCompletedExchange(db, friend.id, 'm5', 'r5', new Date(now+86400000));
    assert.equal((await db.userReferral.findUniqueOrThrow({ where: { id: referral.id } })).status, 'REWARDED');
    assert.equal(await db.accessRewardLedger.count({ where: { sourceEventId: 'reward:' + referral.id } }), 1);
  } finally { process.env = original; }
});

test('test gift reconciliation credits and reverses the creator referral without affecting production', async () => {
  const original = { ...process.env }, originalFetch = globalThis.fetch;
  const n = randomInt(1_000_000_000, 1_900_000_000);
  Object.assign(process.env, {
    NODE_ENV: 'test', TELEGRAM_BOT_TOKEN: '', GPOINT_MONETIZATION_ENV: 'disabled',
    GPOINT_TELEGRAM_STARS_TEST_MODE: 'true', GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN: 'synthetic-bot',
    GPOINT_TELEGRAM_STARS_TEST_USER_IDS: [n, n+1, n+2].join(','),
    TELEGRAM_WEBHOOK_SECRET: 'synthetic-secret', TELEGRAM_BOT_USERNAME: 'gpoint_test_bot',
    GPOINT_REFERRAL_TEST_MODE: 'true', GPOINT_REFERRAL_AVAILABLE: 'true', GPOINT_TRIAL_TRACKING: 'true',
    GPOINT_REFERRAL_ATTRIBUTION: 'true', GPOINT_REFERRAL_REWARDS: 'true',
    GPOINT_CREATOR_REFERRALS_ENABLED: 'true', GPOINT_CREATOR_REFERRAL_TEST_MODE: 'true'
  });
  globalThis.fetch = async input => {
    assert.match(String(input), /^https:\/\/api\.telegram\.org\/botsynthetic-bot\/test\/createInvoiceLink$/);
    return Response.json({ ok: true, result: 'https://t.me/$synthetic' });
  };
  try {
    const auth = new AuthController();
    await auth.auth({}, { initData: signed(n) });
    const inviter = await db.user.findUniqueOrThrow({ where: { telegramUserId: BigInt(n) } });
    const creator = await db.creator.create({ data: { displayName: 'Test inviter', slug: randomUUID(),
      profile: { create: { status: 'APPROVED' } }, owners: { create: { userId: inviter.id } } } });
    const link = (await creatorReferralSummary(db, creator.id, 'TEST')).link!;
    await auth.auth({}, { initData: signed(n+1, new URL(link).searchParams.get('startapp')!) });
    const referred = await db.user.findUniqueOrThrow({ where: { telegramUserId: BigInt(n+1) } });
    const target = await db.creator.create({ data: { displayName: 'Test referred', slug: randomUUID(),
      profile: { create: { status: 'APPROVED' } }, owners: { create: { userId: referred.id } } } });
    const payer = await auth.auth({}, { initData: signed(n+2) });
    const order = await new GiftsController().create({ authorization: 'Bearer ' + payer.accessToken },
      { requestId: randomUUID(), recipientCreatorId: target.id, giftId: 'rose', source: 'profile' });
    const payment = await db.telegramStarsPayment.findUniqueOrThrow({ where: { id: order.paymentId } });
    const stars = new TelegramStarsController(), secret = { 'x-telegram-webhook-secret': 'synthetic-secret' };
    const query = { id: 'q-' + randomUUID(), telegramUserId: String(n+2), currency: 'XTR', totalAmount: 100, invoicePayload: payment.invoicePayload };
    assert.deepEqual(await stars.preCheckout(secret, { query }), { ok: true });
    const charge = 'charge-' + randomUUID();
    await stars.successfulPayment(secret, { updateId: 1, telegramUserId: String(n+2),
      payment: { invoicePayload: payment.invoicePayload, currency: 'XTR', totalAmount: 100, telegramPaymentChargeId: charge } });
    const transaction = { id: charge, date: Math.floor(Date.now()/1000), amount: 100,
      source: { type: 'user', transaction_type: 'invoice_payment', invoice_payload: payment.invoicePayload, user: { id: n+2 } } };
    assert.equal((await stars.reconcileTestTransaction(secret, { transaction })).matched, true);
    await stars.reconcileTestTransaction(secret, { transaction });
    assert.equal((await creatorReferralSummary(db, creator.id, 'TEST')).earnedNanoStars, '4000000000');
    assert.equal((await creatorPayoutBalance(db, creator.id)).availableNanoStars, '0');
    const refund = { id: charge, date: Math.floor(Date.now()/1000), amount: 100,
      receiver: { type: 'user', transaction_type: 'invoice_payment', user: { id: n+2 } } };
    assert.equal((await stars.reconcileTestTransaction(secret, { transaction: refund })).matched, true);
    await stars.reconcileTestTransaction(secret, { transaction: refund });
    const reversed = await creatorReferralSummary(db, creator.id, 'TEST');
    assert.equal(reversed.earnedNanoStars, '0');
    assert.equal(reversed.history.length, 2);
    assert.equal((await creatorPayoutBalance(db, creator.id)).availableNanoStars, '0');
    // Test-bot identities are deliberately excluded from revenue activity.
    // Exercise the accounting path with an eligible synthetic identity in this isolated DB.
    delete process.env.GPOINT_TELEGRAM_STARS_TEST_USER_IDS;
    Object.assign(process.env, { GPOINT_CREATOR_REVENUE_ACCOUNTING: 'true', GPOINT_CREATOR_REVENUE_START_AT: '2020-01-01T00:00:00.000Z' });
    const payerUser = await db.user.findUniqueOrThrow({ where: { telegramUserId: BigInt(n+2) } });
    const now = new Date(), end = new Date(now.getTime() + 60_000), key = randomUUID();
    const subPayment = await db.telegramStarsPayment.create({ data: { invoicePayload: 'premium_' + key, userId: payerUser.id,
      payerTelegramUserId: payerUser.telegramUserId, expectedAmountStars: 240, status: 'PAID' } });
    const subscription = await db.premiumSubscription.create({ data: { userId: payerUser.id, invoicePayload: 'premium_' + key,
      planVersion: 'premium-monthly-v1', priceStars: 240, authorizationEnvironment: 'test',
      authorizationBotFingerprint: telegramIdentityFingerprint('synthetic-bot') } });
    const period = await db.premiumSubscriptionPeriod.create({ data: { subscriptionId: subscription.id, paymentId: subPayment.id,
      chargeId: key, startsAt: new Date(now.getTime() - 60_000), endsAt: end } });
    await recordRevenueReceipt(db, period.id, 240, 0, 0n);
    assert.equal(await stageRevenueExchange(db, payerUser.id, target.id, 'session', 'message', now), true);
    await completeRevenueExchange(db, payerUser.id, target.id, 'session', 'message', 'response', now);
    await closeRevenuePeriod(db, period.id, end);
    assert.equal((await creatorReferralSummary(db, creator.id, 'TEST')).earnedNanoStars, '2400000000');
    await refundPremiumPeriod(db, key, end);
    assert.equal((await creatorReferralSummary(db, creator.id, 'TEST')).earnedNanoStars, '0');
    assert.equal((await creatorPayoutBalance(db, creator.id)).availableNanoStars, '0');
  } finally { globalThis.fetch = originalFetch; process.env = original; }
});
