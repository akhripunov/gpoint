import { paymentPilotOwner, productionMonetizationConfigured } from './monetization-environment.js';
import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, Get, Headers, NotFoundException, Param, Post, UnauthorizedException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { resolveVerifiedTelegramTestSession } from './session.js';
import { giftOrderAuthorized, giftPurchaseEnvironment } from './gift-policy.js';
import { GIFT_PILOT_CONTRACT, postGiftLedger } from './gift-ledger.js';
import { processGiftReaction } from './gift-awareness.js';

const prisma = new PrismaClient();
const TEST_AMOUNT_STARS = 1;
const TEST_PRODUCT = 'GPoint test purchase';

export type TelegramStarsActivityType = 'purchase' | 'refund';
export type TelegramStarsActivityStatus = 'paid' | 'refund_pending' | 'refunded';
export type TelegramStarsActivityItem = {
  id: string;
  type: TelegramStarsActivityType;
  amountStars: number;
  status: TelegramStarsActivityStatus;
  occurredAt: string;
  description: string | null;
};
type TelegramStarsActivityCursor = { version: 1; occurredAt: string; orderId: string; type: TelegramStarsActivityType };

export function parseTelegramStarsActivityLimit(value?: string): number {
  if (value === undefined) return 20;
  if (!/^[1-9]\d*$/.test(value)) throw new BadRequestException('Invalid transaction page size');
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > 50) throw new BadRequestException('Invalid transaction page size');
  return parsed;
}

export function encodeTelegramStarsActivityCursor(cursor: TelegramStarsActivityCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

export function parseTelegramStarsActivityCursor(value?: string): TelegramStarsActivityCursor | null {
  if (value === undefined) return null;
  if (value.length > 512) throw new BadRequestException('Invalid transaction cursor');
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Partial<TelegramStarsActivityCursor>;
    if (parsed.version !== 1 || typeof parsed.orderId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(parsed.orderId) ||
        (parsed.type !== 'purchase' && parsed.type !== 'refund') || typeof parsed.occurredAt !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(parsed.occurredAt) ||
        !Number.isFinite(Date.parse(parsed.occurredAt)) || new Date(parsed.occurredAt).toISOString() !== parsed.occurredAt ||
        encodeTelegramStarsActivityCursor(parsed as TelegramStarsActivityCursor) !== value) {
      throw new Error('invalid cursor');
    }
    return parsed as TelegramStarsActivityCursor;
  } catch {
    throw new BadRequestException('Invalid transaction cursor');
  }
}

function activityAfterCursor(dateField: 'paidAt' | 'refundedAt', type: TelegramStarsActivityType, cursor: TelegramStarsActivityCursor): Prisma.TelegramStarsPaymentWhereInput {
  const date = new Date(cursor.occurredAt);
  const dateIsBefore = dateField === 'paidAt' ? { paidAt: { lt: date } } : { refundedAt: { lt: date } };
  const sameDateAndSmallerId = dateField === 'paidAt'
    ? { paidAt: date, id: { lt: cursor.orderId } }
    : { refundedAt: date, id: { lt: cursor.orderId } };
  const alternatives: Prisma.TelegramStarsPaymentWhereInput[] = [
    dateIsBefore,
    sameDateAndSmallerId,
  ];
  if (type < cursor.type) alternatives.push(dateField === 'paidAt' ? { paidAt: date, id: cursor.orderId } : { refundedAt: date, id: cursor.orderId });
  return { OR: alternatives };
}

function activityItem(orderId: string, type: TelegramStarsActivityType, amountStars: number, status: TelegramStarsActivityStatus, occurredAt: Date): TelegramStarsActivityItem {
  const id = createHash('sha256').update('gpoint-stars-activity-v1\0').update(orderId).update('\0').update(type).digest('hex').slice(0, 24);
  return { id: `stars_${id}`, type, amountStars, status, occurredAt: occurredAt.toISOString(), description: null };
}

export async function telegramStarsActivityPage(
  userId: string,
  cursorValue?: string,
  limit = 20,
  database: Pick<PrismaClient, 'telegramStarsPayment'> = prisma,
  includeTestGifts = false,
) {
  const cursor = parseTelegramStarsActivityCursor(cursorValue);
  const pageSize = parseTelegramStarsActivityLimit(String(limit));
  const eligibleStatuses = ['PAID', 'REFUND_PENDING', 'REFUNDED'];
  const paidWhere: Prisma.TelegramStarsPaymentWhereInput = { userId, currency: 'XTR', status: { in: eligibleStatuses }, paidAt: { not: null } };
  const refundWhere: Prisma.TelegramStarsPaymentWhereInput = { userId, currency: 'XTR', status: 'REFUNDED', refundedAt: { not: null } };
  if (!includeTestGifts) {
    paidWhere.giftOrder = null;
    refundWhere.giftOrder = null;
  }
  if (cursor) {
    paidWhere.AND = [activityAfterCursor('paidAt', 'purchase', cursor)];
    refundWhere.AND = [activityAfterCursor('refundedAt', 'refund', cursor)];
  }
  const select = { id: true, expectedAmountStars: true, status: true, paidAt: true, refundedAt: true,
    ...(includeTestGifts ? { giftOrder: { select: { giftName: true } } } : {}) } as const;
  const [paidOrders, refundedOrders] = await Promise.all([
    database.telegramStarsPayment.findMany({ where: paidWhere, select, orderBy: [{ paidAt: 'desc' }, { id: 'desc' }], take: pageSize + 1 }),
    database.telegramStarsPayment.findMany({ where: refundWhere, select, orderBy: [{ refundedAt: 'desc' }, { id: 'desc' }], take: pageSize + 1 }),
  ]);
  const events = [
    ...paidOrders.flatMap((order) => order.paidAt ? [{ orderId: order.id, item: activityItem(order.id, 'purchase', -order.expectedAmountStars, order.status === 'REFUND_PENDING' ? 'refund_pending' : order.status === 'REFUNDED' ? 'refunded' : 'paid', order.paidAt) }] : []),
    ...refundedOrders.flatMap((order) => order.refundedAt ? [{ orderId: order.id, item: activityItem(order.id, 'refund', order.expectedAmountStars, 'refunded', order.refundedAt) }] : []),
  ].sort((a, b) => Date.parse(b.item.occurredAt) - Date.parse(a.item.occurredAt) || b.orderId.localeCompare(a.orderId) || b.item.type.localeCompare(a.item.type));
  const page = events.slice(0, pageSize);
  const hasMore = events.length > pageSize;
  const last = page.at(-1);
  const giftNames = new Map([...paidOrders, ...refundedOrders].map(order => [order.id,
    (order as typeof order & { giftOrder?: { giftName: string } | null }).giftOrder?.giftName]));
  return {
    paymentsEnabled: telegramStarsCreatorEarningsAvailability().paymentsEnabled,
    unit: 'XTR' as const,
    items: page.map((event) => ({ ...event.item, description: giftNames.get(event.orderId)
      ? `${giftNames.get(event.orderId)} gift · test` : null })),
    nextCursor: hasMore && last
      ? encodeTelegramStarsActivityCursor({ version: 1, occurredAt: last.item.occurredAt, orderId: last.orderId, type: last.item.type })
      : null,
  };
}

export function telegramStarsTestMode(env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV === 'production' || env.GPOINT_TELEGRAM_STARS_TEST_MODE !== 'true') return false;
  try {
    const database = new URL(env.DATABASE_URL ?? '');
    const databaseName = decodeURIComponent(database.pathname.slice(1));
    return ['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) && /(?:^|_)test$/i.test(databaseName);
  } catch { return false; }
}

export function telegramStarsCreatorEarningsAvailability() {
  return { paymentsEnabled: false as const, creatorAccountingAvailable: false as const, unit: 'XTR' as const };
}

export function telegramStarsTestUserAllowed(telegramUserId: string, env: NodeJS.ProcessEnv = process.env) {
  const allowed = new Set((env.GPOINT_TELEGRAM_STARS_TEST_USER_IDS ?? '').split(',').map(value => value.trim()).filter(value => /^\d+$/.test(value) && BigInt(value) > 0n));
  return allowed.has(telegramUserId);
}

export function parseTelegramStarsAmount(value: unknown): number {
  const amount = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) throw new Error('INVALID_STARS_AMOUNT');
  return amount;
}

type PendingOrder = { invoicePayload: string; payerTelegramUserId: bigint; expectedAmountStars: number; currency: string; status: string; telegramPaymentChargeId: string | null; telegramPreCheckoutQueryId?: string | null };
type Checkout = { id: string; invoicePayload: string; telegramUserId: string; currency: string; totalAmount: number };
type Payment = Omit<Checkout, 'id'> & { telegramPaymentChargeId: string; subscriptionExpirationDate?: number; isRecurring?: boolean; isFirstRecurring?: boolean };
type TelegramTransactionUser = { id: number };
type TelegramTransactionPartner = { type: string; transaction_type?: string; user?: TelegramTransactionUser; invoice_payload?: string; affiliate?: { amount?: number; nanostar_amount?: number } };
type TelegramStarTransaction = { id: string; date: number; amount: number; nanostar_amount?: number; source?: TelegramTransactionPartner; receiver?: TelegramTransactionPartner };

function currentTestBotIdentity() {
  const token = process.env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN;
  return token ? createHash('sha256').update(token).digest('hex') : null;
}

async function giftCheckoutAllowed(paymentId: string) {
  const gift = await prisma.giftOrder.findUnique({ where: { paymentId } });
  if (!gift) return !productionMonetizationConfigured();
  if (!giftOrderAuthorized(gift) || giftPurchaseEnvironment(gift.payerTelegramUserId.toString()) !== gift.environment) return false;
  if (paymentPilotOwner(gift.payerTelegramUserId.toString()) && gift.contractVersion !== GIFT_PILOT_CONTRACT) return false;
  if (gift.contractVersion === GIFT_PILOT_CONTRACT && !paymentPilotOwner(gift.payerTelegramUserId.toString())) return false;
  return Boolean(await prisma.creator.findFirst({ where: { id: gift.recipientCreatorId,
    profile: { status: 'APPROVED', isTestPersona: false }, NOT: { owners: { some: { userId: gift.senderId } } } }, select: { id: true } }));
}

async function reconciliationIssue(key: string, reason: string, orderId?: string) {
  const dedupeKey = createHash('sha256').update(key).digest('hex');
  await prisma.giftReconciliationIssue.upsert({ where: { dedupeKey }, create: { dedupeKey, reason, orderId }, update: {} });
  console.warn('GIFT_RECONCILIATION_MISMATCH', { reason, orderId });
}

function isTelegramStarTransaction(value: unknown): value is TelegramStarTransaction {
  if (!value || typeof value !== 'object') return false;
  const tx = value as Partial<TelegramStarTransaction>;
  const hasSource = tx.source !== undefined && tx.source !== null;
  const hasReceiver = tx.receiver !== undefined && tx.receiver !== null;
  if (typeof tx.id !== 'string' || tx.id.length === 0 || !Number.isSafeInteger(tx.date) || tx.date! <= 0 ||
      !Number.isSafeInteger(tx.amount) || tx.amount! <= 0 || hasSource === hasReceiver) return false;
  if (tx.nanostar_amount !== undefined && (!Number.isInteger(tx.nanostar_amount) || tx.nanostar_amount !== 0)) return false;
  const partner = (hasSource ? tx.source : tx.receiver) as TelegramTransactionPartner | undefined;
  return !!partner && typeof partner.type === 'string' && (partner.type !== 'user' ||
    (!!partner.user && Number.isSafeInteger(partner.user.id) && partner.user.id > 0));
}

export function validateTelegramStarsPreCheckout(order: PendingOrder | null | undefined, query: Checkout) {
  if (!order || !query.id || !['PENDING', 'CHECKOUT_PENDING'].includes(order.status) || query.invoicePayload !== order.invoicePayload ||
      query.telegramUserId !== order.payerTelegramUserId.toString() || query.currency !== 'XTR' ||
      query.currency !== order.currency || query.totalAmount !== order.expectedAmountStars) return false;
  return order.status === 'PENDING' || order.telegramPreCheckoutQueryId === query.id;
}

export function validateTelegramStarsSuccessfulPayment(order: PendingOrder | null | undefined, payment: Payment) {
  if (!order || !payment.telegramPaymentChargeId || payment.invoicePayload !== order.invoicePayload ||
      payment.telegramUserId !== order.payerTelegramUserId.toString() || payment.currency !== 'XTR' ||
      payment.currency !== order.currency || payment.totalAmount !== order.expectedAmountStars) return false;
  if (['PAID', 'REFUND_PENDING', 'REFUNDED'].includes(order.status)) return order.telegramPaymentChargeId === payment.telegramPaymentChargeId;
  return ['PENDING', 'CHECKOUT_PENDING', 'CANCELLED'].includes(order.status) && order.telegramPaymentChargeId === null;
}

export function buildTelegramStarsInvoiceRequest(payload: string, amount: number) {
  if (!payload || Buffer.byteLength(payload, 'utf8') > 128) throw new Error('INVALID_INVOICE_PAYLOAD');
  return { title: TEST_PRODUCT, description: 'Closed Telegram Stars test transaction', payload,
    provider_token: '', currency: 'XTR', prices: [{ label: 'Test purchase', amount: parseTelegramStarsAmount(amount) }] };
}

export function classifyTelegramStarTransaction(order: { invoicePayload: string; payerTelegramUserId: bigint; expectedAmountStars: number; telegramPaymentChargeId?: string | null }, tx: unknown): 'PAID' | 'REFUNDED' | null {
  if (!isTelegramStarTransaction(tx)) return null;
  if (tx.source?.type === 'user' && tx.source.transaction_type === 'invoice_payment' &&
      (!order.telegramPaymentChargeId || tx.id === order.telegramPaymentChargeId) &&
      tx.source.invoice_payload === order.invoicePayload && String(tx.source.user?.id) === order.payerTelegramUserId.toString() &&
      tx.amount === order.expectedAmountStars) return 'PAID';
  if (!order.telegramPaymentChargeId || tx.id !== order.telegramPaymentChargeId) return null;
  if (tx.receiver?.type === 'user' && tx.receiver.transaction_type === 'invoice_payment' &&
      String(tx.receiver.user?.id) === order.payerTelegramUserId.toString() && tx.amount === order.expectedAmountStars) return 'REFUNDED';
  return null;
}

export async function telegramTestApi(method: string, body: Record<string, unknown>) {
  if (!telegramStarsTestMode()) throw new UnauthorizedException('Telegram Stars test mode is unavailable');
  const token = process.env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN;
  if (!token) throw new UnauthorizedException('Telegram test bot is unavailable');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/test/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal,
    });
    const result = await response.json() as { ok?: boolean; result?: unknown };
    if (!response.ok || !result.ok) throw new Error('TELEGRAM_TEST_API_FAILED');
    return result.result;
  } catch {
    throw new BadRequestException('Telegram test payment request failed');
  } finally { clearTimeout(timeout); }
}

// Production calls use the production bot endpoint only. Test credentials never
// fall back to production credentials, or vice versa.
export async function telegramPremiumApi(method: string, body: Record<string, unknown>) {
  if (!productionMonetizationConfigured()) return telegramTestApi(method, body);
  const token = process.env.TELEGRAM_BOT_TOKEN!;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body), signal: controller.signal,
    });
    const result = await response.json() as { ok?: boolean; result?: unknown };
    if (!response.ok || !result.ok) throw new Error('TELEGRAM_PAYMENT_API_FAILED');
    return result.result;
  } catch { throw new BadRequestException('Telegram payment request failed'); }
  finally { clearTimeout(timeout); }
}

async function findTestRefund(order: { invoicePayload: string; payerTelegramUserId: bigint; expectedAmountStars: number; telegramPaymentChargeId?: string | null }) {
  let offset = 0;
  for (let page = 0; page < 5; page += 1) {
    const result = await telegramTestApi('getStarTransactions', { limit: 100, offset }) as { transactions?: TelegramStarTransaction[] };
    const transactions = result?.transactions ?? [];
    const match = transactions.find(item => classifyTelegramStarTransaction(order, item) === 'REFUNDED');
    if (match) return match;
    if (transactions.length < 100) break;
    offset += transactions.length;
  }
  return null;
}

export async function authenticatedTelegramStarsTestUser(headers: Record<string, string | undefined>) {
  if (!telegramStarsTestMode()) throw new NotFoundException();
  const userId = resolveVerifiedTelegramTestSession(headers.authorization?.replace(/^Bearer\s+/i, ''));
  if (!userId) throw new UnauthorizedException();
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, telegramUserId: true } });
  if (!user || user.telegramUserId <= 0n || !telegramStarsTestUserAllowed(user.telegramUserId.toString())) throw new NotFoundException();
  return user;
}
const authenticatedUser = authenticatedTelegramStarsTestUser;

async function recordSuccessfulPayment(input: { updateId: number; telegramUserId: string; payment: Omit<Payment, 'telegramUserId'> }) {
  if (!Number.isSafeInteger(input.updateId) || !/^\d+$/.test(input.telegramUserId)) throw new BadRequestException('Invalid Telegram payment update');
  const order = await prisma.telegramStarsPayment.findUnique({ where: { invoicePayload: input.payment.invoicePayload } });
  if (!order || (!productionMonetizationConfigured() && !telegramStarsTestUserAllowed(input.telegramUserId)) || input.telegramUserId !== order.payerTelegramUserId.toString()) throw new BadRequestException('Telegram payer mismatch');
  const payment: Payment = { ...input.payment, telegramUserId: input.telegramUserId };
  if (!validateTelegramStarsSuccessfulPayment(order, payment)) throw new BadRequestException('Payment does not match test order');
  if (['PAID', 'REFUND_PENDING', 'REFUNDED'].includes(order.status)) {
    console.info('GIFT_PAYMENT_DUPLICATE', { paymentId: order.id });
    return { status: order.status, duplicate: true };
  }
  const changed = await prisma.$transaction(async tx => {
    const paidAt = new Date();
    const result = await tx.telegramStarsPayment.updateMany({
      where: { id: order.id, status: { in: ['PENDING', 'CHECKOUT_PENDING', 'CANCELLED'] }, telegramPaymentChargeId: null },
      data: { status: 'PAID', telegramPaymentChargeId: payment.telegramPaymentChargeId, paidAt },
    });
    if (result.count) await postGiftLedger(tx, order.id, false, paidAt);
    return result;
  });
  if (!changed.count) {
    const current = await prisma.telegramStarsPayment.findUnique({ where: { id: order.id } });
    if (current && ['PAID', 'REFUND_PENDING', 'REFUNDED'].includes(current.status) && current.telegramPaymentChargeId === input.payment.telegramPaymentChargeId) return { status: current.status, duplicate: true };
    throw new ConflictException('Payment order changed');
  }
  // Payment and delivery are already committed. Generation cannot delay their acknowledgement.
  if (order.invoicePayload.startsWith('gift_')) {
    void prisma.giftOrder.findUnique({ where: { paymentId: order.id }, select: { id: true } })
      .then(gift => gift ? processGiftReaction(prisma, gift.id) : undefined)
      .catch(() => console.warn('GIFT_REACTION_START_FAILED'));
  }
  console.info('GIFT_PAYMENT_CONFIRMED', { paymentId: order.id });
  return { status: 'PAID', duplicate: false };
}

export async function confirmRefund(paymentId: string) {
  const premium = await import('./premium-subscription.js');
  const period = await prisma.premiumSubscriptionPeriod.findUnique({ where: { paymentId } });
  if (period) return premium.refundPremiumPeriod(prisma, period.chargeId);
  return prisma.$transaction(async tx => {
    const refundedAt = new Date();
    const result = await tx.telegramStarsPayment.updateMany({
      where: { id: paymentId, status: { in: ['PAID', 'REFUND_PENDING'] } },
      data: { status: 'REFUNDED', refundedAt },
    });
    if (result.count) await postGiftLedger(tx, paymentId, true, refundedAt);
    return result;
  });
}

async function createTestInvoiceForUser(user: { id: string; telegramUserId: bigint }) {
  const payload = randomUUID();
  const order = await prisma.telegramStarsPayment.create({ data: {
    invoicePayload: payload, userId: user.id, payerTelegramUserId: user.telegramUserId,
    expectedAmountStars: TEST_AMOUNT_STARS, currency: 'XTR', status: 'PENDING',
  } });
  try {
    const invoiceUrl = await telegramTestApi('createInvoiceLink', buildTelegramStarsInvoiceRequest(payload, order.expectedAmountStars)) as string;
    return { invoiceUrl, paymentId: order.id, amountStars: order.expectedAmountStars, currency: order.currency };
  } catch (error) {
    await prisma.telegramStarsPayment.updateMany({ where: { id: order.id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
    throw error;
  }
}

const TELEGRAM_ID_MAX = 9_223_372_036_854_775_807n;

async function createTestInvoiceForTelegramId(telegramUserId: string) {
  if (!/^\d+$/.test(telegramUserId) || BigInt(telegramUserId) <= 0n || BigInt(telegramUserId) > TELEGRAM_ID_MAX || !telegramStarsTestUserAllowed(telegramUserId)) throw new NotFoundException();
  const user = await prisma.user.findUnique({ where: { telegramUserId: BigInt(telegramUserId) }, select: { id: true, telegramUserId: true } });
  if (!user) throw new NotFoundException();
  return createTestInvoiceForUser(user);
}

async function recordTelegramTransaction(transaction: unknown) {
  if (!isTelegramStarTransaction(transaction)) return { matched: false };
  const premiumPeriod = await prisma.premiumSubscriptionPeriod.findUnique({ where: { chargeId: transaction.id }, include: { subscription: { include: { user: { select: { telegramUserId: true } } } } } });
  if (premiumPeriod && transaction.receiver?.type === 'user' && transaction.receiver.transaction_type === 'invoice_payment' && String(transaction.receiver.user?.id) === premiumPeriod.subscription.user.telegramUserId.toString() &&
      transaction.amount === premiumPeriod.subscription.priceStars) {
    const { refundPremiumPeriod } = await import('./premium-subscription.js');
    return { matched: true, ...await refundPremiumPeriod(prisma, transaction.id) };
  }
  const reconciledGift = await prisma.giftOrder.findFirst({ where: { payment: { telegramPaymentChargeId: transaction.id } }, include: { payment: true } });
  if (reconciledGift && giftOrderAuthorized(reconciledGift) && transaction.receiver?.type === 'user' &&
      transaction.receiver.transaction_type === 'invoice_payment' && String(transaction.receiver.user?.id) === reconciledGift.payerTelegramUserId.toString() &&
      transaction.amount === reconciledGift.amountStars) {
    await confirmRefund(reconciledGift.paymentId);
    return { matched: true, status: 'REFUNDED' };
  }
  if (transaction.source?.type === 'user' && transaction.source.invoice_payload?.startsWith('gift_')) {
    const order = await prisma.giftOrder.findFirst({ where: { payment: { invoicePayload: transaction.source.invoice_payload } }, include: { payment: true } });
    if (!order || !giftOrderAuthorized(order) || !order.payment.telegramPreCheckoutQueryId ||
        String(transaction.source.user?.id) !== order.payerTelegramUserId.toString() || transaction.amount !== order.amountStars ||
        (order.payment.telegramPaymentChargeId && order.payment.telegramPaymentChargeId !== transaction.id)) return { matched: false };
    if (transaction.source.affiliate) { await reconciliationIssue('gift-affiliate:' + order.id, 'EXTERNAL_AFFILIATE_DEDUCTION', order.id); return { matched: false }; }
    const result = await recordSuccessfulPayment({ updateId: 0, telegramUserId: order.payerTelegramUserId.toString(),
      payment: { invoicePayload: order.payment.invoicePayload, currency: 'XTR', totalAmount: transaction.amount, telegramPaymentChargeId: transaction.id } });
    // Both environments require the same verified receipt for referral accounting.
    // The order and ledger retain their environment, and payouts only use PRODUCTION.
    await prisma.$executeRaw`INSERT INTO "GiftReceipt" ("orderId", "chargeId", "amountStars", "createdAt")
      VALUES (${order.id}, ${transaction.id}, ${transaction.amount}, ${new Date().toISOString()}::text::timestamp) ON CONFLICT ("orderId") DO NOTHING`;
    const receipt = await prisma.$queryRaw<{ chargeId: string; amountStars: number }[]>`SELECT "chargeId", "amountStars" FROM "GiftReceipt" WHERE "orderId" = ${order.id}`;
    if (receipt[0]?.chargeId !== transaction.id || receipt[0].amountStars !== transaction.amount) throw new ConflictException('Gift receipt mismatch');
    return { matched: true, ...result };
  }
  const receiver = transaction.receiver;
  if (receiver?.type === 'user' && receiver.transaction_type === 'invoice_payment') {
    const payer = String(receiver.user?.id ?? '');
    if (!telegramStarsTestUserAllowed(payer)) return { matched: false };
    const order = await prisma.telegramStarsPayment.findUnique({ where: { telegramPaymentChargeId: transaction.id } });
    if (!order || classifyTelegramStarTransaction(order, transaction) !== 'REFUNDED') {
      await reconciliationIssue(`unknown-refund:${transaction.id}`, 'UNKNOWN_OR_MISMATCHED_REFUND');
      return { matched: false };
    }
    await confirmRefund(order.id);
    console.info('GIFT_REFUND_CONFIRMED', { paymentId: order.id });
    return { matched: true, status: 'REFUNDED' };
  }
  const source = transaction.source;
  if (source?.type !== 'user' || source.transaction_type !== 'invoice_payment' || !source.invoice_payload || !source.user?.id) return { matched: false };
  const telegramUserId = String(source.user.id);
  // Telegram's transaction feed omits subscription expiration and recurring proof.
  // Never synthesize entitlement from an incomplete transaction.
  if (source.invoice_payload.startsWith('premium_')) {
    const { premiumUserAllowed } = await import('./premium-subscription.js');
    if (!premiumUserAllowed(telegramUserId) && !productionMonetizationConfigured()) return { matched: false };
    const known = await prisma.premiumSubscriptionPeriod.findUnique({ where: { chargeId: transaction.id },
      include: { subscription: { include: { user: { select: { telegramUserId: true } } } } } });
    const { authorizedOrder } = await import('./premium-subscription.js');
    if (known && authorizedOrder(known.subscription) && known.subscription.invoicePayload === source.invoice_payload &&
        known.subscription.user.telegramUserId.toString() === telegramUserId && known.subscription.priceStars === transaction.amount) {
      const { revenueEnabled, recordRevenueReceipt } = await import('./creator-revenue.js');
      if (revenueEnabled()) {
        const affiliate = source.affiliate;
        const a = affiliate?.amount ?? 0, n = affiliate?.nanostar_amount ?? 0;
        if (!Number.isSafeInteger(a) || a < 0 || !Number.isSafeInteger(n) || n < 0 || n >= 1e9) throw new BadRequestException('Invalid affiliate amount');
        await recordRevenueReceipt(prisma, known.id, transaction.amount, transaction.nanostar_amount ?? 0, BigInt(a)*1000000000n + BigInt(n));
      }
      return { matched: true, status: 'PAID', duplicate: true };
    }
    await reconciliationIssue(`premium-proof:${transaction.id}`, 'PREMIUM_PAYMENT_PROOF_REQUIRED');
    return { matched: false };
  }
  if (!telegramStarsTestUserAllowed(telegramUserId)) return { matched: false };
  const order = await prisma.telegramStarsPayment.findUnique({ where: { invoicePayload: source.invoice_payload } });
  if (!order || classifyTelegramStarTransaction(order, transaction) !== 'PAID') {
    await reconciliationIssue(`unknown-payment:${transaction.id}`, 'UNKNOWN_OR_MISMATCHED_PAYMENT');
    return { matched: false };
  }
  if (source.affiliate) {
    const gift = await prisma.giftOrder.findUnique({ where: { paymentId: order.id }, select: { id: true } });
    if (gift) await reconciliationIssue(`affiliate:${gift.id}`, 'EXTERNAL_AFFILIATE_DEDUCTION', gift.id);
  }
  // getStarTransactions is Telegram's Stars ledger and has no currency field; XTR is established by this authenticated route.
  const result = await recordSuccessfulPayment({ updateId: 0, telegramUserId, payment: {
    invoicePayload: source.invoice_payload, currency: 'XTR', totalAmount: transaction.amount, telegramPaymentChargeId: transaction.id,
  } });
  const gift = await prisma.giftOrder.findUnique({ where: { paymentId: order.id }, include: { entries: true } });
  if (gift && (gift.entries.filter(e => e.operation === 'CREDIT').length !== (gift.platformStars > 0 ? 2 : 1) ||
      !['DELIVERED', 'REFUNDED'].includes(gift.deliveryStatus) ||
      gift.entries.filter(e => e.operation === 'CREDIT').reduce((sum, e) => sum + e.amountStars, 0) !== order.expectedAmountStars)) {
    await reconciliationIssue(`ledger-mismatch:${gift.id}`, 'PAYMENT_LEDGER_OR_DELIVERY_MISMATCH', gift.id);
  }
  return { matched: true, ...result };
}

@Controller('telegram-stars')
export class TelegramStarsController {
  @Post('test-invoice')
  async createTestInvoice(@Headers() headers: Record<string, string | undefined>) {
    return createTestInvoiceForUser(await authenticatedUser(headers));
  }

  @Post('internal/test-invoice')
  async createTestInvoiceFromBot(@Headers() headers: Record<string, string | undefined>, @Body() body: { telegramUserId?: string }) {
    if (!telegramStarsTestMode() || !process.env.TELEGRAM_WEBHOOK_SECRET || headers['x-telegram-webhook-secret'] !== process.env.TELEGRAM_WEBHOOK_SECRET) throw new UnauthorizedException();
    if (!body?.telegramUserId) throw new BadRequestException('Telegram user ID required');
    return createTestInvoiceForTelegramId(body.telegramUserId);
  }

  @Post('internal/reconcile-transaction')
  async reconcileTestTransaction(@Headers() headers: Record<string, string | undefined>, @Body() body: { transaction?: unknown }) {
    if ((!telegramStarsTestMode() && !productionMonetizationConfigured()) || !process.env.TELEGRAM_WEBHOOK_SECRET || headers['x-telegram-webhook-secret'] !== process.env.TELEGRAM_WEBHOOK_SECRET) throw new UnauthorizedException();
    if (!telegramStarsTestMode()) {
      // Reconcile only an order bound to this bot, even after pilot shutdown.
      if (!isTelegramStarTransaction(body?.transaction)) return { matched: false };
      const tx = body.transaction;
      const payer = String((tx.source ?? tx.receiver)?.user?.id ?? '');
      const known = await prisma.premiumSubscriptionPeriod.findUnique({ where: { chargeId: tx.id },
        include: { subscription: { include: { user: { select: { telegramUserId: true } } } } } });
      const gift = await prisma.giftOrder.findFirst({ where: { OR: [{ payment: { telegramPaymentChargeId: tx.id } },
        ...(tx.source?.invoice_payload ? [{ payment: { invoicePayload: tx.source.invoice_payload } }] : [])] } });
      if (gift && giftOrderAuthorized(gift) && gift.payerTelegramUserId.toString() === payer) return recordTelegramTransaction(tx);
      const { authorizedOrder } = await import('./premium-subscription.js');
      if (!known || !authorizedOrder(known.subscription) || known.subscription.user.telegramUserId.toString() !== payer) return { matched: false };
    }
    if (!body?.transaction) throw new BadRequestException('Telegram transaction required');
    return recordTelegramTransaction(body.transaction);
  }

  @Get('test-payment/:paymentId')
  async testPaymentStatus(@Headers() headers: Record<string, string | undefined>, @Param('paymentId') paymentId: string) {
    const { id: userId } = await authenticatedUser(headers);
    const order = await prisma.telegramStarsPayment.findFirst({ where: { id: paymentId, userId }, select: { id: true, status: true, currency: true, expectedAmountStars: true, createdAt: true, paidAt: true, refundedAt: true } });
    if (!order) throw new NotFoundException('Test transaction not found');
    return order;
  }

  @Post('test-cancel')
  async cancelTestPayment(@Headers() headers: Record<string, string | undefined>, @Body() body: { paymentId?: string }) {
    const { id: userId } = await authenticatedUser(headers);
    if (!body?.paymentId) throw new BadRequestException('paymentId required');
    const expiredCheckout = new Date(Date.now() - 10 * 60_000);
    const changed = await prisma.telegramStarsPayment.updateMany({ where: {
      id: body.paymentId, userId,
      OR: [{ status: 'PENDING' }, { status: 'CHECKOUT_PENDING', updatedAt: { lt: expiredCheckout } }],
    }, data: { status: 'CANCELLED', updatedAt: new Date() } });
    if (changed.count) return { status: 'CANCELLED' };
    const current = await prisma.telegramStarsPayment.findFirst({ where: { id: body.paymentId, userId }, select: { status: true } });
    if (!current) throw new NotFoundException('Test transaction not found');
    if (current.status === 'CHECKOUT_PENDING') throw new ConflictException('Telegram checkout is in progress');
    if (current.status === 'CANCELLED') return { status: 'CANCELLED', duplicate: true };
    throw new ConflictException('Test transaction can no longer be cancelled');
  }

  @Post('test-refund')
  async refundTestPayment(@Headers() headers: Record<string, string | undefined>, @Body() body: { paymentId?: string }) {
    const { id: userId } = await authenticatedUser(headers);
    if (!body?.paymentId) throw new BadRequestException('paymentId required');
    const order = await prisma.telegramStarsPayment.findFirst({ where: { id: body.paymentId, userId, status: { in: ['PAID', 'REFUND_PENDING', 'REFUNDED'] } } });
    if (!order || !order.telegramPaymentChargeId) throw new NotFoundException('Paid test transaction not found');
    if (order.status === 'REFUNDED') return { status: 'REFUNDED', duplicate: true };
    const existingRefund = await findTestRefund(order);
    if (existingRefund) {
      await confirmRefund(order.id);
      return { status: 'REFUNDED', reconciled: true };
    }
    const claimed = await prisma.telegramStarsPayment.updateMany({
      where: { id: order.id, status: 'PAID' },
      data: { status: 'REFUND_PENDING', updatedAt: new Date() },
    });
    if (!claimed.count) {
      const confirmed = await findTestRefund(order);
      if (confirmed) await confirmRefund(order.id);
      const current = await prisma.telegramStarsPayment.findUnique({ where: { id: order.id }, select: { status: true } });
      return { status: current?.status ?? 'REFUND_PENDING', reconciled: current?.status === 'REFUNDED' };
    }
    let refund;
    try {
      const payer = Number(order.payerTelegramUserId);
      if (!Number.isSafeInteger(payer) || payer <= 0) throw new BadRequestException('Invalid Telegram payer');
      await telegramTestApi('refundStarPayment', { user_id: payer, telegram_payment_charge_id: order.telegramPaymentChargeId });
      refund = await findTestRefund(order);
    } catch {
      // Telegram may have accepted the refund while the response was lost. Read back before reporting failure.
      try { refund = await findTestRefund(order); } catch { refund = null; }
      if (!refund) {
        const gift = await prisma.giftOrder.findUnique({ where: { paymentId: order.id }, select: { id: true } });
        if (gift) await reconciliationIssue(`pending-refund:${gift.id}`, 'REFUND_RESULT_UNCONFIRMED', gift.id);
        throw new BadRequestException('Telegram refund result is not yet confirmed; retry to reconcile');
      }
    }
    if (refund) await confirmRefund(order.id);
    const current = await prisma.telegramStarsPayment.findUnique({ where: { id: order.id }, select: { status: true } });
    return { status: current?.status ?? 'REFUND_PENDING', reconciled: current?.status === 'REFUNDED' };
  }

  @Post('internal/pre-checkout')
  async preCheckout(@Headers() headers: Record<string, string | undefined>, @Body() body: { updateId?: number; query?: { id?: string; telegramUserId?: string; currency?: string; totalAmount?: number; invoicePayload?: string } }) {
    if ((!telegramStarsTestMode() && !productionMonetizationConfigured()) || !process.env.TELEGRAM_WEBHOOK_SECRET || headers['x-telegram-webhook-secret'] !== process.env.TELEGRAM_WEBHOOK_SECRET) throw new UnauthorizedException();
    const query = body?.query;
    if (!query?.id || !query.invoicePayload || !query.telegramUserId || !query.currency) return { ok: false };
    const checkout = { id: query.id, invoicePayload: query.invoicePayload, telegramUserId: query.telegramUserId, currency: query.currency, totalAmount: query.totalAmount as number };
    if (query.invoicePayload.startsWith('premium_')) {
      const { premiumPreCheckout } = await import('./premium-subscription.js');
      return { ok: await premiumPreCheckout(prisma, checkout) };
    }
    const order = await prisma.telegramStarsPayment.findUnique({ where: { invoicePayload: query.invoicePayload } });
    if (!validateTelegramStarsPreCheckout(order, checkout)) return { ok: false };
    if (!order || (!telegramStarsTestMode() && !query.invoicePayload.startsWith('gift_')) ||
        (!productionMonetizationConfigured() && !telegramStarsTestUserAllowed(checkout.telegramUserId)) || !await giftCheckoutAllowed(order.id)) {
      console.info('GIFT_PRECHECKOUT_REJECTED');
      return { ok: false };
    }
    if (order?.status === 'CHECKOUT_PENDING') return { ok: order.telegramPreCheckoutQueryId === checkout.id };
    const reserved = await prisma.telegramStarsPayment.updateMany({ where: { id: order!.id, status: 'PENDING', telegramPreCheckoutQueryId: null }, data: { status: 'CHECKOUT_PENDING', telegramPreCheckoutQueryId: checkout.id, updatedAt: new Date() } });
    if (reserved.count) { console.info('GIFT_PRECHECKOUT_ACCEPTED', { paymentId: order!.id }); return { ok: true }; }
    const current = await prisma.telegramStarsPayment.findUnique({ where: { id: order!.id } });
    return { ok: validateTelegramStarsPreCheckout(current, checkout) && current?.status === 'CHECKOUT_PENDING' };
  }

  @Post('internal/successful-payment')
  async successfulPayment(@Headers() headers: Record<string, string | undefined>, @Body() body: { updateId?: number; telegramUserId?: string; payment?: Omit<Payment, 'telegramUserId'> }) {
    if ((!telegramStarsTestMode() && !productionMonetizationConfigured()) || !process.env.TELEGRAM_WEBHOOK_SECRET || headers['x-telegram-webhook-secret'] !== process.env.TELEGRAM_WEBHOOK_SECRET) throw new UnauthorizedException();
    if (!body?.payment || !body.telegramUserId) throw new BadRequestException('Payment proof required');
    if (body.payment.invoicePayload?.startsWith('premium_')) {
      if (!Number.isSafeInteger(body.updateId)) throw new BadRequestException('Invalid update');
      const { recordPremiumPayment } = await import('./premium-subscription.js');
      return recordPremiumPayment(prisma, body.telegramUserId, body.payment);
    }
    if (!telegramStarsTestMode()) {
      if (!body.payment.invoicePayload?.startsWith('gift_') || !Number.isSafeInteger(body.updateId)) throw new UnauthorizedException();
      const gift = await prisma.giftOrder.findFirst({ where: { payment: { invoicePayload: body.payment.invoicePayload } }, include: { payment: true } });
      if (!gift || !giftOrderAuthorized(gift) || gift.payment.telegramPreCheckoutQueryId === null) throw new UnauthorizedException();
    }
    return recordSuccessfulPayment({ updateId: body.updateId as number, telegramUserId: body.telegramUserId, payment: body.payment });
  }
}
