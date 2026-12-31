import { paymentSupportUrl, paymentTermsUrl } from './payment-support.js';
import { proAiPolicyReady } from './ai-cost-control.js';
import { reverseRevenuePeriod, revenueEnabled, revenueStart } from './creator-revenue.js';
import { productionMonetizationConfigured, paymentPilotOwner, paymentPurchaseAllowed, productionEnforcementApproved, publicAccessStart, telegramIdentityFingerprint } from './monetization-environment.js';
import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, Get, Headers, NotFoundException, Post, UnauthorizedException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { resolveVerifiedTelegramProductionSession, resolveVerifiedTelegramTestSession } from './session.js';
import { telegramStarsTestMode, telegramStarsTestUserAllowed, telegramPremiumApi } from './telegram-stars.js';
import { settleAccess, referralFlags } from './user-referral-policy.js';
import { ensureTrial } from './user-referral.js';
import { POINTS_LIMITS } from './points-policy.js';

import { PLUS_PLAN, PREMIUM_TIER_PLAN, PREMIUM_TIER_STARS, PRO_PLAN, PREMIUM_PERIOD, PLUS_REFERENCE_STARS, purchasablePlan, planPrice, subscriptionPlans } from './premium-plans.js';
export { PREMIUM_PERIOD } from './premium-plans.js';
export const PREMIUM_PLAN = PLUS_PLAN;
export function premiumFlags(env: NodeJS.ProcessEnv = process.env) {
  // Test and production credentials and rollout scopes are isolated.
  const isolated = env.NODE_ENV === 'test' && telegramStarsTestMode(env) &&
    env.GPOINT_PREMIUM_TEST_MODE === 'true';
  const production = productionMonetizationConfigured(env);
  const flag = (key: string) => (isolated || (production && ['pilot','all'].includes(env.GPOINT_MONETIZATION_SCOPE ?? ''))) && env[key] === 'true';
  const price = planPrice(PLUS_PLAN, env);
  // Public sales must not promise paid access before enforcement is configured.
  const accessStart = publicAccessStart(env);
  const publicAccessReady = env.GPOINT_MONETIZATION_SCOPE !== 'all' ||
    (env.GPOINT_MONETIZATION_ALL_APPROVED === 'true' && env.GPOINT_PAYMENT_PILOT_PRICING !== 'true' &&
      price === PLUS_REFERENCE_STARS && !!accessStart && accessStart <= new Date() && flag('GPOINT_TRIAL_TRACKING') &&
      flag('GPOINT_PREMIUM_ENFORCEMENT') && productionEnforcementApproved(env));
  return { purchase: flag('GPOINT_PREMIUM_PURCHASE') && flag('GPOINT_PREMIUM_ENTITLEMENT') && price !== null &&
      (isolated || (publicAccessReady && env.GPOINT_MONETIZATION_PAYMENTS_APPROVED === 'true' && revenueEnabled(env) && revenueStart(env)! <= new Date() && Boolean(paymentSupportUrl(env) && paymentTermsUrl(env)))),
    entitlement: flag('GPOINT_PREMIUM_ENTITLEMENT'), enforcement: flag('GPOINT_PREMIUM_ENFORCEMENT') &&
      (isolated || productionEnforcementApproved(env)) &&
      (env.GPOINT_MONETIZATION_SCOPE !== 'all' || (!!accessStart && accessStart <= new Date() && flag('GPOINT_TRIAL_TRACKING'))),
    revenue: flag('GPOINT_CONVERSATIONS_REVENUE_EVENTS'), price };
}
export function premiumUserAllowed(id: string) {
  return productionMonetizationConfigured() ? paymentPurchaseAllowed(id) : telegramStarsTestUserAllowed(id);
}
export function purchasePlanPrice(plan: string, userId: string, env: NodeJS.ProcessEnv = process.env) {
  // Pro remains available to local tests and historical payment processing only.
  if (productionMonetizationConfigured(env) && plan === PRO_PLAN) return null;
  if (productionMonetizationConfigured(env) && plan === PREMIUM_TIER_PLAN && env.GPOINT_MONETIZATION_SCOPE !== 'all') return null;
  if (productionMonetizationConfigured(env) && env.GPOINT_PAYMENT_PILOT_PRICING === 'true') {
    return plan === PLUS_PLAN && paymentPilotOwner(userId, env) ? 1 : null;
  }
  const price = planPrice(plan, env);
  // A one-Star production price is reserved for the explicitly scoped pilot.
  return productionMonetizationConfigured(env) && price === 1 ? null : price;
}
// A checkout reservation binds an order to the bot that authorized it.
// Existing obligations survive purchase and pilot shutdown.
export function authorizedOrder(order: { authorizationEnvironment: string | null; authorizationBotFingerprint: string | null }) {
  if (productionMonetizationConfigured()) return order.authorizationEnvironment === 'production' &&
    order.authorizationBotFingerprint === telegramIdentityFingerprint(process.env.TELEGRAM_BOT_TOKEN!);
  return process.env.NODE_ENV === 'test' && telegramStarsTestMode() && Boolean(process.env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN) && order.authorizationEnvironment === 'test' &&
    order.authorizationBotFingerprint === telegramIdentityFingerprint(process.env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN ?? '');
}
function authorizationBinding() {
  return productionMonetizationConfigured()
    ? { authorizationEnvironment: 'production', authorizationBotFingerprint: telegramIdentityFingerprint(process.env.TELEGRAM_BOT_TOKEN!) }
    : { authorizationEnvironment: 'test', authorizationBotFingerprint: telegramIdentityFingerprint(process.env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN ?? '') };
}
type Tx = Prisma.TransactionClient;
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
async function transaction<T>(db: PrismaClient, fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let i=0;;i++) {
    try { return await db.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }); }
    catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError) || !['P2034','P2002'].includes(e.code) || i >= 8) throw e;
      await new Promise(resolve => setTimeout(resolve, (i+1)*5));
    }
  }
}

export function premiumInvoiceRequest(payload: string, price: number, plan: string = PLUS_PLAN, oneTime = false) {
  if (!purchasablePlan(plan) || !payload || Buffer.byteLength(payload) > 128 || !Number.isSafeInteger(price) || price < 1 || price > 10000) throw new Error('INVALID_PREMIUM_PLAN');
  const name = subscriptionPlans[plan].name;
  return { title: name, description: '30 days of ' + name, payload,
    currency: 'XTR', prices: [{ label: name + (oneTime ? ' · 30 days' : ' monthly'), amount: price }],
    ...(oneTime ? {} : { subscription_period: PREMIUM_PERIOD }) };
}

// The prefix is assigned by the server only when reserving a one-time pilot order.
// Historical recurring orders retain their original contract after pilot shutdown.
function isOneTimePilot(order: { invoicePayload: string; planVersion: string; priceStars: number }) {
  return order.invoicePayload.startsWith('premium_pilot_') && order.planVersion === PLUS_PLAN && order.priceStars === 1;
}

// An unaccepted invoice can be replaced. An accepted checkout must be reconciled.
export function premiumCheckoutOpen(input: {
  hasActivePeriod: boolean; renewalNeedsCancellation: boolean; plan: string; price: number | null;
  hasPendingPayment?: boolean;
  order: { status: string; planVersion: string; priceStars: number; firstChargeId: string | null } | null;
}): boolean {
  if (input.hasActivePeriod || input.renewalNeedsCancellation || input.hasPendingPayment || input.price === null) return false;
  const order = input.order;
  if (order?.status === 'CHECKOUT_PENDING') return false;
  if (order?.status === 'PENDING') {
    return !order.firstChargeId;
  }
  return true;
}

export async function createPremiumInvoice(db: PrismaClient, userId: string, telegramId: bigint, now = new Date(), api = telegramPremiumApi, plan: string = PLUS_PLAN) {
  const flags = premiumFlags();
  const price = purchasePlanPrice(plan, telegramId.toString());
  if (!flags.purchase || !price || !purchasablePlan(plan) || (plan === PRO_PLAN && (process.env.GPOINT_PRO_PURCHASE !== 'true' || (productionMonetizationConfigured() && !proAiPolicyReady()))) || !premiumUserAllowed(telegramId.toString())) throw new NotFoundException();
  const order = await transaction(db, async tx => {
    // An expired recurring contract may still be retried by Telegram. Require
    // confirmed cancellation before opening a different checkout.
    const renewing = await tx.premiumSubscription.findFirst({ where: { userId,
      status: { in: ['ACTIVE','CANCELLED','EXPIRED'] }, renewalStatus: { in: ['ON','UNKNOWN'] },
      firstChargeId: { not: null }, periods: { none: { refundedAt: null, endsAt: { gt: now } } } } });
    if (renewing && !isOneTimePilot(renewing)) throw new ConflictException('Cancel renewal before changing plans');
    await tx.premiumSubscription.updateMany({ where: { userId, status: { in: ['ACTIVE','CANCELLED'] },
      periods: { none: { refundedAt: null, endsAt: { gt: now } } } }, data: { status: 'EXPIRED' } });
    const current = await tx.premiumSubscription.findFirst({ where: { userId, status: { in: ['PENDING','CHECKOUT_PENDING','ACTIVE','CANCELLED'] } } });
    if (current?.status === 'PENDING') {
      const payment = await tx.telegramStarsPayment.findUnique({ where: { invoicePayload: current.invoicePayload } });
      const periods = await tx.premiumSubscriptionPeriod.count({ where: { subscriptionId: current.id } });
      if (current.firstChargeId || payment || periods) throw new ConflictException('Payment requires reconciliation');
      if (current.planVersion === plan && current.priceStars === price) return current;
      // The old payload is no longer accepted by pre-checkout. Both operations
      // serialize with pre-checkout so an accepted payment cannot be replaced.
      await tx.premiumSubscription.update({ where: { id: current.id }, data: { status: 'EXPIRED' } });
    } else if (current) {
      throw new ConflictException('Premium subscription already exists');
    }
    if (price === 1 && productionMonetizationConfigured() &&
        await tx.premiumSubscription.findFirst({ where: { userId, planVersion: PLUS_PLAN, priceStars: 1 } })) {
      throw new ConflictException('Payment pilot subscription already used');
    }
    const pilot = productionMonetizationConfigured() && paymentPilotOwner(telegramId.toString());
    return tx.premiumSubscription.create({ data: { userId, invoicePayload: (pilot ? 'premium_pilot_' : 'premium_') + randomUUID(), planVersion: plan, priceStars: price } });
  });
  // Keep the reservation on transport failure: Telegram may have created the invoice.
  const invoiceUrl = await api('createInvoiceLink', premiumInvoiceRequest(order.invoicePayload, order.priceStars, order.planVersion, isOneTimePilot(order)));
  if (typeof invoiceUrl !== 'string' || !/^https:\/\/t\.me\//.test(invoiceUrl)) throw new Error('INVALID_INVOICE_URL');
  return { invoiceUrl, subscriptionId: order.id };
}

type Checkout = { id: string; telegramUserId: string; invoicePayload: string; currency: string; totalAmount: number };
export async function premiumPreCheckout(db: PrismaClient, q: Checkout) {
  if ((!productionMonetizationConfigured() && !process.env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN) || !premiumFlags().purchase || !q?.id || !premiumUserAllowed(q.telegramUserId) || q.currency !== 'XTR') return false;
  return transaction(db, async tx => {
    const order = await tx.premiumSubscription.findUnique({ where: { invoicePayload: q.invoicePayload }, include: { user: { select: { telegramUserId: true } } } });
    if (!order || order.user.telegramUserId.toString() !== q.telegramUserId || order.priceStars !== q.totalAmount ||
        order.priceStars !== purchasePlanPrice(order.planVersion, q.telegramUserId) ||
        !purchasablePlan(order.planVersion) ||
        !['PENDING','CHECKOUT_PENDING'].includes(order.status)) return false;
    // The query ID is bound to the existing Stars journal reservation.
    const payment = await tx.telegramStarsPayment.findUnique({ where: { invoicePayload: q.invoicePayload } });
    if (order.planVersion === PRO_PLAN && (process.env.GPOINT_PRO_PURCHASE !== 'true' || (productionMonetizationConfigured() && !proAiPolicyReady()))) return false;
    if (payment) return authorizedOrder(order) && payment.telegramPreCheckoutQueryId === q.id && payment.status === 'CHECKOUT_PENDING';
    const other = await tx.premiumSubscription.findFirst({ where: { userId: order.userId, id: { not: order.id },
      status: { in: ['PENDING', 'CHECKOUT_PENDING', 'ACTIVE', 'CANCELLED'] } }, select: { id: true } });
    if (other) return false;
    await tx.telegramStarsPayment.create({ data: { invoicePayload: q.invoicePayload, userId: order.userId,
      payerTelegramUserId: order.user.telegramUserId, expectedAmountStars: order.priceStars, currency: 'XTR',
      status: 'CHECKOUT_PENDING', telegramPreCheckoutQueryId: q.id } });
    await tx.premiumSubscription.update({ where: { id: order.id }, data: { status: 'CHECKOUT_PENDING', ...authorizationBinding() } });
    return true;
  });
}

type PaymentProof = { invoicePayload: string; currency: string; totalAmount: number; telegramPaymentChargeId: string;
  subscriptionExpirationDate?: number; isRecurring?: boolean; isFirstRecurring?: boolean };
async function refreshPaidAccess(tx: Tx, userId: string, now: Date) {
  const row = await tx.userAccessEntitlement.findUnique({ where: { userId } }) ??
    (referralFlags().trial ? await ensureTrial(tx, userId, now) : null);
  const periods = await tx.premiumSubscriptionPeriod.findMany({ where: { subscription: { userId }, refundedAt: null,
    endsAt: { gt: row?.accountedAt ?? now } }, orderBy: { startsAt: 'asc' } });
  // A delayed trusted payment may cover part of the interval since the last
  // settlement. Spend free time only for the uncovered portion of that interval.
  const settled = row ? settleAccess(row, now) : { freeSeconds: 0, referralSeconds: 0, accountedAt: now };
  if (row && now > row.accountedAt) {
    const start = row.accountedAt.getTime(), end = now.getTime();
    const coverage = periods.map(p => [p.startsAt.getTime(), p.endsAt.getTime()]);
    if (row.subscriptionEndsAt) coverage.push([start, row.subscriptionEndsAt.getTime()]);
    coverage.sort((a,b) => a[0]-b[0]);
    let cursor = start, uncovered = 0;
    for (const [from,to] of coverage) {
      if (to <= cursor || from >= end) continue;
      if (from > cursor) uncovered += Math.min(from,end)-cursor;
      cursor = Math.max(cursor, Math.min(to,end));
    }
    uncovered += Math.max(0,end-cursor);
    settled.freeSeconds = Math.max(0,row.freeSeconds-Math.floor(uncovered/1000));
    settled.referralSeconds = Math.min(row.referralSeconds,settled.freeSeconds);
  }
  let paidUntil: Date | null = null;
  for (const period of periods) {
    if (period.startsAt <= (paidUntil ?? now) && (!paidUntil || period.endsAt > paidUntil)) paidUntil = period.endsAt;
  }
  await tx.userAccessEntitlement.upsert({ where: { userId }, create: { userId, freeSeconds: settled.freeSeconds,
    referralSeconds: settled.referralSeconds, accountedAt: now, subscriptionEndsAt: paidUntil },
    update: { freeSeconds: settled.freeSeconds, referralSeconds: settled.referralSeconds, accountedAt: now, subscriptionEndsAt: paidUntil } });
}
async function applyPremiumPayment(db: PrismaClient, telegramUserId: string, p: PaymentProof, now = new Date(), receivedAt = now) {
  // Only previously bound orders can be processed after purchase or pilot shutdown.
  if (!/^\d+$/.test(telegramUserId) ||
      p?.currency !== 'XTR' || !p.telegramPaymentChargeId) throw new BadRequestException('Invalid subscription proof');
  return transaction(db, async tx => {
    const order = await tx.premiumSubscription.findUnique({ where: { invoicePayload: p.invoicePayload }, include: { user: { select: { telegramUserId: true } } } });
    if (!order || order.user.telegramUserId.toString() !== telegramUserId || order.priceStars !== p.totalAmount ||
        !authorizedOrder(order) || !purchasablePlan(order.planVersion) || !['CHECKOUT_PENDING','ACTIVE','CANCELLED','EXPIRED'].includes(order.status)) throw new BadRequestException('Subscription mismatch');
    const oneTime = isOneTimePilot(order);
    if (oneTime ? (p.isRecurring || p.isFirstRecurring || p.subscriptionExpirationDate !== undefined) :
      !Number.isSafeInteger(p.subscriptionExpirationDate)) throw new BadRequestException('Invalid subscription proof');
    const end = oneTime ? new Date(receivedAt.getTime() + PREMIUM_PERIOD * 1000) : new Date(p.subscriptionExpirationDate! * 1000);
    const start = new Date(end.getTime() - PREMIUM_PERIOD * 1000);
    if (!Number.isFinite(end.getTime()) || end.getTime() > now.getTime() + (PREMIUM_PERIOD + 300) * 1000) throw new BadRequestException('Invalid subscription period');
    const otherOpen = await tx.premiumSubscription.findFirst({ where: { userId: order.userId, id: { not: order.id },
      status: { in: ['PENDING','CHECKOUT_PENDING','ACTIVE','CANCELLED'] } }, select: { id: true } });
    const previous = await tx.premiumSubscriptionPeriod.findUnique({ where: { chargeId: p.telegramPaymentChargeId } });
    if (previous) {
      if (previous.subscriptionId !== order.id || previous.endsAt.getTime() !== end.getTime()) throw new ConflictException('Charge mismatch');
      return { status: 'DUPLICATE' };
    }
    if (otherOpen) throw new ConflictException('Another subscription is open; reconciliation required');
    if (oneTime && order.firstChargeId) throw new ConflictException('Pilot payment already used');
    if (!oneTime && order.firstChargeId && !p.isRecurring) throw new BadRequestException('Recurring proof required');
    if (!oneTime && !order.firstChargeId && !p.isFirstRecurring) throw new BadRequestException('Initial subscription proof required');
    if (order.firstChargeId && p.isFirstRecurring) throw new ConflictException('Duplicate initial subscription');
    const overlap = await tx.premiumSubscriptionPeriod.findFirst({ where: { subscriptionId: order.id, startsAt: { lt: end }, endsAt: { gt: start } } });
    if (overlap) throw new ConflictException('Overlapping subscription period');
    const payment = await tx.telegramStarsPayment.findUnique({ where: { invoicePayload: p.invoicePayload } });
    if (!payment || payment.userId !== order.userId || !payment.telegramPreCheckoutQueryId) throw new BadRequestException('Checkout reservation missing');
    const first = !order.firstChargeId;
    const journal = first ? await tx.telegramStarsPayment.update({ where: { id: payment.id }, data: { status: 'PAID', telegramPaymentChargeId: p.telegramPaymentChargeId, paidAt: now } }) :
      await tx.telegramStarsPayment.create({ data: { invoicePayload: 'premium_charge_' + digest(p.telegramPaymentChargeId), userId: order.userId,
        payerTelegramUserId: BigInt(telegramUserId), expectedAmountStars: order.priceStars, currency: 'XTR', status: 'PAID',
        telegramPaymentChargeId: p.telegramPaymentChargeId, paidAt: now } });
    const period = await tx.premiumSubscriptionPeriod.create({ data: { subscriptionId: order.id, paymentId: journal.id, chargeId: p.telegramPaymentChargeId, startsAt: start, endsAt: end } });
    await tx.premiumFinancialEvent.create({ data: { periodId: period.id, sourceKey: 'credit:' + digest(p.telegramPaymentChargeId), kind: 'PAYMENT', amountStars: order.priceStars } });
    await tx.premiumSubscription.update({ where: { id: order.id }, data: { ...(first ? { firstChargeId: p.telegramPaymentChargeId } : {}),
      status: order.status === 'CANCELLED' ? 'CANCELLED' : 'ACTIVE', renewalStatus: oneTime ? 'OFF' : order.renewalStatus === 'UNKNOWN' ? 'ON' : order.renewalStatus } });
    await refreshPaidAccess(tx, order.userId, now);
    return { status: 'PAID' };
  });
}

// Persist verified Telegram proof before applying it. A crash or an out-of-order
// renewal leaves a durable inbox row for the next recovery pass.
export async function recordPremiumPayment(db: PrismaClient, telegramUserId: string, proof: PaymentProof, now = new Date()) {
  if (!/^\d+$/.test(telegramUserId) || proof?.currency !== 'XTR' ||
      !proof.telegramPaymentChargeId || !proof.invoicePayload?.startsWith('premium_')) throw new BadRequestException('Invalid subscription proof');
  const order = await db.premiumSubscription.findUnique({ where: { invoicePayload: proof.invoicePayload }, include: { user: { select: { telegramUserId: true } } } });
  if (!order || !authorizedOrder(order) || !purchasablePlan(order.planVersion) || order.user.telegramUserId.toString() !== telegramUserId || order.priceStars !== proof.totalAmount ||
      !['CHECKOUT_PENDING','ACTIVE','CANCELLED','EXPIRED'].includes(order.status)) throw new BadRequestException('Subscription mismatch');
  if (isOneTimePilot(order) ? (proof.isRecurring || proof.isFirstRecurring || proof.subscriptionExpirationDate !== undefined) :
    !Number.isSafeInteger(proof.subscriptionExpirationDate)) throw new BadRequestException('Invalid subscription proof');
  const existing = await db.premiumPaymentInbox.upsert({ where: { chargeId: proof.telegramPaymentChargeId }, update: {},
    create: { chargeId: proof.telegramPaymentChargeId, invoicePayload: proof.invoicePayload, telegramUserId, proof: JSON.parse(JSON.stringify(proof)) } });
  if (existing.invoicePayload !== proof.invoicePayload || existing.telegramUserId !== telegramUserId) throw new ConflictException('Charge mismatch');
  const stored = existing.proof as unknown as PaymentProof;
  if (stored.totalAmount !== proof.totalAmount || stored.subscriptionExpirationDate !== proof.subscriptionExpirationDate ||
      stored.isFirstRecurring !== proof.isFirstRecurring || stored.isRecurring !== proof.isRecurring) throw new ConflictException('Charge mismatch');
  try {
    const result = await applyPremiumPayment(db, telegramUserId, stored, now, existing.receivedAt);
    await db.premiumPaymentInbox.update({ where: { chargeId: existing.chargeId }, data: { processedAt: now, lastAttemptAt: now } });
    return result;
  } catch (error) {
    await db.premiumPaymentInbox.update({ where: { chargeId: existing.chargeId }, data: { lastAttemptAt: now } });
    throw error;
  }
}

export async function recoverPremiumPayments(db: PrismaClient, now = new Date()) {
  if (!productionMonetizationConfigured() && !(process.env.NODE_ENV === 'test' && telegramStarsTestMode())) return;
  const pending = await db.premiumPaymentInbox.findMany({ where: { processedAt: null },
    orderBy: [{ lastAttemptAt: { sort: 'asc', nulls: 'first' } }, { receivedAt: 'asc' }], take: 100 });
  for (const row of pending) {
    try {
      await applyPremiumPayment(db, row.telegramUserId, row.proof as unknown as PaymentProof, now, row.receivedAt);
      await db.premiumPaymentInbox.update({ where: { chargeId: row.chargeId }, data: { processedAt: now, lastAttemptAt: now } });
    } catch {
      await db.premiumPaymentInbox.update({ where: { chargeId: row.chargeId }, data: { lastAttemptAt: now } });
      console.warn('PREMIUM_PAYMENT_RECOVERY_PENDING');
    }
  }
}

export async function refundPremiumPeriod(db: PrismaClient, chargeId: string, now = new Date()) {
  return transaction(db, async tx => {
    const period = await tx.premiumSubscriptionPeriod.findUnique({ where: { chargeId }, include: { subscription: true } });
    if (!period || !authorizedOrder(period.subscription)) throw new NotFoundException();
    if (period.refundedAt) return { status: 'DUPLICATE' };
    await reverseRevenuePeriod(tx, period.id);
    await tx.premiumSubscriptionPeriod.update({ where: { id: period.id }, data: { refundedAt: now } });
    await tx.premiumFinancialEvent.create({ data: { periodId: period.id, sourceKey: 'refund:' + digest(chargeId),
      kind: 'REFUND', amountStars: -period.subscription.priceStars } });
    await tx.telegramStarsPayment.update({ where: { id: period.paymentId }, data: { status: 'REFUNDED', refundedAt: now } });
    const remaining = await tx.premiumSubscriptionPeriod.findFirst({ where: { subscriptionId: period.subscriptionId, refundedAt: null, endsAt: { gt: now } } });
    if (!remaining) await tx.premiumSubscription.update({ where: { id: period.subscriptionId }, data: { status: 'EXPIRED' } });
    await refreshPaidAccess(tx, period.subscription.userId, now);
    return { status: 'REFUNDED' };
  });
}

// Operator-only entry point. The caller must authenticate an administrator.
// A lost Telegram response leaves REFUND_PENDING for authenticated reconciliation.
export async function requestPremiumRefund(db: PrismaClient, chargeId: string,
  refund: (telegramId: number, charge: string) => Promise<unknown>) {
  const period = await db.premiumSubscriptionPeriod.findUnique({ where: { chargeId },
    include: { subscription: { include: { user: { select: { telegramUserId: true } } } }, payment: true } });
  if (!period || !authorizedOrder(period.subscription)) throw new NotFoundException();
  if (period.refundedAt) return { status: 'DUPLICATE' };
  const telegramId = Number(period.subscription.user.telegramUserId);
  if (!Number.isSafeInteger(telegramId) || telegramId <= 0 || period.payment.telegramPaymentChargeId !== chargeId ||
      period.payment.expectedAmountStars !== period.subscription.priceStars || period.payment.userId !== period.subscription.userId)
    throw new BadRequestException('Refund payment mismatch');
  const claimed = await db.telegramStarsPayment.updateMany({ where: { id: period.paymentId, status: 'PAID' }, data: { status: 'REFUND_PENDING' } });
  if (!claimed.count) return { status: 'REFUND_PENDING' };
  const result = await refund(telegramId, chargeId);
  if (result !== true) throw new ConflictException('Refund confirmation required');
  return refundPremiumPeriod(db, chargeId);
}

// Persist renewal changes only after the bound Telegram bot confirms the operation.
export async function editPremiumRenewal(db: PrismaClient, userId: string, cancel: boolean,
  edit: (userId: number, chargeId: string, canceled: boolean) => Promise<unknown>, now = new Date()) {
  const order = await db.premiumSubscription.findFirst({ where: { userId, status: { in: ['ACTIVE','CANCELLED','EXPIRED'] },
    firstChargeId: { not: null }, ...(cancel ? { renewalStatus: { in: ['ON','UNKNOWN'] } } : { periods: { some: { refundedAt: null, endsAt: { gt: now } } } }) },
    orderBy: { createdAt: 'desc' }, include: { user: { select: { telegramUserId: true } } } });
  if (!order?.firstChargeId || !authorizedOrder(order)) throw new NotFoundException();
  if (isOneTimePilot(order)) throw new ConflictException('Pilot access does not renew');
  const telegramId = Number(order.user.telegramUserId);
  if (!Number.isSafeInteger(telegramId)) throw new UnauthorizedException();
  if (await edit(telegramId, order.firstChargeId, cancel) !== true) throw new ConflictException('Renewal change not confirmed');
  await db.premiumSubscription.update({ where: { id: order.id }, data: { renewalStatus: cancel ? 'OFF' : 'ON', status: cancel ? 'CANCELLED' : 'ACTIVE' } });
  return { renewalStatus: cancel ? 'OFF' : 'ON' };
}

const db = new PrismaClient();
@Controller('premium')
export class PremiumController {
  private async user(headers: Record<string, string | undefined>) {
    const token = headers.authorization?.replace(/^Bearer\s+/i, '');
    const id = productionMonetizationConfigured()
      ? resolveVerifiedTelegramProductionSession(token, telegramIdentityFingerprint(process.env.TELEGRAM_BOT_TOKEN!))
      : resolveVerifiedTelegramTestSession(token);
    if (!id) throw new UnauthorizedException();
    const user = await db.user.findUnique({ where: { id }, select: { id: true, telegramUserId: true } });
    if (!user) throw new UnauthorizedException();
    if (!premiumUserAllowed(user.telegramUserId.toString())) {
      const existing = await db.premiumSubscription.findMany({ where: { userId: user.id }, select: { authorizationEnvironment: true, authorizationBotFingerprint: true } });
      if (!existing.some(authorizedOrder)) throw new UnauthorizedException();
    }
    return user;
  }
  @Get('state') async state(@Headers() headers: Record<string, string | undefined>) {
    const user = await this.user(headers);
    const order = await db.premiumSubscription.findFirst({ where: { userId: user.id }, orderBy: { createdAt: 'desc' },
      include: { periods: { where: { refundedAt: null }, orderBy: { endsAt: 'desc' } }, _count: { select: { periods: true } } } });
    const pendingPayment = order?.status === 'PENDING' ? await db.telegramStarsPayment.findUnique({
      where: { invoicePayload: order.invoicePayload }, select: { id: true } }) : null;
    const hasPendingPayment = !!pendingPayment || (order?.status === 'PENDING' && order._count.periods > 0);
    const now = new Date();
    const period = order?.periods.find(p => p.startsAt <= now && p.endsAt > now);
    const end = period?.endsAt ?? order?.periods[0]?.endsAt;
    const price = purchasePlanPrice(PLUS_PLAN, user.telegramUserId.toString());
    const renewalNeedsCancellation = !period && !!order?.firstChargeId &&
      (order.renewalStatus === 'ON' || order.renewalStatus === 'UNKNOWN') && !isOneTimePilot(order);
    const plans = ([PLUS_PLAN, PREMIUM_TIER_PLAN] as const).map(id => {
      const checkoutPrice = purchasePlanPrice(id, user.telegramUserId.toString());
      const referencePrice = id === PLUS_PLAN ? PLUS_REFERENCE_STARS : PREMIUM_TIER_STARS;
      const displayPrice = !productionMonetizationConfigured() ? checkoutPrice ?? referencePrice :
        process.env.GPOINT_PAYMENT_PILOT_PRICING === 'true' && checkoutPrice === 1 ? 1 : referencePrice;
      return { id, name: subscriptionPlans[id].name, priceStars: displayPrice,
        dailyPoints: id === PLUS_PLAN ? POINTS_LIMITS.plus : POINTS_LIMITS.premium,
        purchaseAvailable: premiumCheckoutOpen({ hasActivePeriod: !!period, renewalNeedsCancellation, hasPendingPayment, plan: id, price: checkoutPrice, order }) &&
          premiumFlags().purchase && premiumUserAllowed(user.telegramUserId.toString()) && checkoutPrice === displayPrice };
    });
    return { supportUrl: paymentSupportUrl(), termsUrl: paymentTermsUrl(), plans, freeDailyPoints: POINTS_LIMITS.free, planVersion: order?.planVersion ?? PREMIUM_PLAN, priceStars: price, subscriptionPriceStars: order?.priceStars ?? null, purchaseAvailable: plans[0].purchaseAvailable,
      renewalNeedsCancellation,
      status: period ? 'ACTIVE' : order?.status === 'PENDING' || order?.status === 'CHECKOUT_PENDING' ? 'PENDING' : order ? 'EXPIRED' : 'NONE',
      expiresAt: end?.toISOString() ?? null, renewalStatus: order && isOneTimePilot(order) ? 'UNKNOWN' : order?.renewalStatus ?? 'UNKNOWN' };
  }
  @Post('invoice') async invoice(@Headers() headers: Record<string, string | undefined>, @Body() body?: { planVersion?: string }) {
    const user = await this.user(headers);
    return createPremiumInvoice(db, user.id, user.telegramUserId, new Date(), telegramPremiumApi, body?.planVersion ?? PLUS_PLAN);
  }
  @Post('admin/refund') async refund(@Headers() headers: Record<string, string>, @Body() body: { chargeId?: string }) {
    if (!productionMonetizationConfigured() || process.env.GPOINT_PREMIUM_REFUNDS_APPROVED !== 'true')
      throw new NotFoundException();
    const token = headers.authorization?.replace(/^Bearer\s+/i, '');
    const userId = resolveVerifiedTelegramProductionSession(token, telegramIdentityFingerprint(process.env.TELEGRAM_BOT_TOKEN!));
    if (!userId) throw new UnauthorizedException();
    const admin = await db.userRole.findUnique({ where: { userId_role: { userId, role: 'ADMIN' } } });
    if (!admin) throw new UnauthorizedException();
    if (typeof body?.chargeId !== 'string' || !body.chargeId || body.chargeId.length > 256) throw new BadRequestException();
    return requestPremiumRefund(db, body.chargeId, (id, charge) => telegramPremiumApi('refundStarPayment', {
      user_id: id, telegram_payment_charge_id: charge }));
  }
  @Post('renewal') async renewal(@Headers() headers: Record<string, string | undefined>, @Body() body: { canceled?: boolean }) {
    const user = await this.user(headers);
    if (typeof body?.canceled !== 'boolean') throw new BadRequestException();
    return editPremiumRenewal(db, user.id, body.canceled, (id, charge, canceled) =>
      telegramPremiumApi('editUserStarSubscription', { user_id: id, telegram_payment_charge_id: charge, is_canceled: canceled }));
  }
}
