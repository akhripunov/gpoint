import { randomUUID } from 'node:crypto';
import { BadRequestException, Body, Controller, Get, Headers, NotFoundException, Param, Post, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { resolveSession } from './session.js';

const prisma = new PrismaClient();
const TEST_AMOUNT_STARS = 1;
const TEST_PRODUCT = 'GPoint test purchase';

export function telegramStarsTestMode(env: NodeJS.ProcessEnv = process.env) {
  return env.NODE_ENV !== 'production' && env.GPOINT_TELEGRAM_STARS_TEST_MODE === 'true';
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

type PendingOrder = { invoicePayload: string; payerTelegramUserId: bigint; expectedAmountStars: number; currency: string; status: string; telegramPaymentChargeId: string | null };
type Checkout = { invoicePayload: string; telegramUserId: string; currency: string; totalAmount: number };
type Payment = Checkout & { telegramPaymentChargeId: string };

export function validateTelegramStarsPreCheckout(order: PendingOrder | null | undefined, query: Checkout) {
  return !!order && order.status === 'PENDING' && query.invoicePayload === order.invoicePayload &&
    query.telegramUserId === order.payerTelegramUserId.toString() && query.currency === 'XTR' &&
    query.currency === order.currency && query.totalAmount === order.expectedAmountStars;
}

export function validateTelegramStarsSuccessfulPayment(order: PendingOrder | null | undefined, payment: Payment) {
  if (!order || !payment.telegramPaymentChargeId || payment.invoicePayload !== order.invoicePayload ||
      payment.telegramUserId !== order.payerTelegramUserId.toString() || payment.currency !== 'XTR' ||
      payment.currency !== order.currency || payment.totalAmount !== order.expectedAmountStars) return false;
  return order.status === 'PENDING' || (order.status === 'PAID' && order.telegramPaymentChargeId === payment.telegramPaymentChargeId);
}

export function buildTelegramStarsInvoiceRequest(payload: string, amount: number) {
  if (!payload || Buffer.byteLength(payload, 'utf8') > 128) throw new Error('INVALID_INVOICE_PAYLOAD');
  return { title: TEST_PRODUCT, description: 'Closed Telegram Stars test transaction', payload,
    provider_token: '', currency: 'XTR', prices: [{ label: 'Test purchase', amount: parseTelegramStarsAmount(amount) }] };
}

export function classifyTelegramStarTransaction(order: { invoicePayload: string; payerTelegramUserId: bigint; expectedAmountStars: number; telegramPaymentChargeId?: string | null }, tx: any): 'PAID' | 'REFUNDED' | null {
  if (!tx) return null;
  if (tx.source?.type === 'user' && tx.source.transaction_type === 'invoice_payment' &&
      (!order.telegramPaymentChargeId || tx.id === order.telegramPaymentChargeId) &&
      tx.source.invoice_payload === order.invoicePayload && String(tx.source.user?.id) === order.payerTelegramUserId.toString() &&
      tx.amount === order.expectedAmountStars) return 'PAID';
  if (!order.telegramPaymentChargeId || tx.id !== order.telegramPaymentChargeId) return null;
  if (tx.receiver?.type === 'user' && String(tx.receiver.user?.id) === order.payerTelegramUserId.toString() &&
      tx.amount === -order.expectedAmountStars) return 'REFUNDED';
  return null;
}

async function telegramTestApi(method: string, body: Record<string, unknown>) {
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

async function findTestRefund(order: { invoicePayload: string; payerTelegramUserId: bigint; expectedAmountStars: number; telegramPaymentChargeId?: string | null }) {
  let offset = 0;
  for (let page = 0; page < 5; page += 1) {
    const result = await telegramTestApi('getStarTransactions', { limit: 100, offset }) as { transactions?: any[] };
    const transactions = result?.transactions ?? [];
    const match = transactions.find(item => classifyTelegramStarTransaction(order, item) === 'REFUNDED');
    if (match) return match;
    if (transactions.length < 100) break;
    offset += transactions.length;
  }
  return null;
}

async function authenticatedUser(headers: Record<string, string | undefined>) {
  if (!telegramStarsTestMode()) throw new NotFoundException();
  const userId = resolveSession(headers.authorization?.replace(/^Bearer\s+/i, ''));
  if (!userId) throw new UnauthorizedException();
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, telegramUserId: true } });
  if (!user || user.telegramUserId <= 0n || !telegramStarsTestUserAllowed(user.telegramUserId.toString())) throw new NotFoundException();
  return user;
}

async function recordSuccessfulPayment(input: { updateId: number; telegramUserId: string; payment: Omit<Payment, 'telegramUserId'> }) {
  if (!Number.isSafeInteger(input.updateId) || !/^\d+$/.test(input.telegramUserId)) throw new BadRequestException('Invalid Telegram payment update');
  const order = await prisma.telegramStarsPayment.findUnique({ where: { invoicePayload: input.payment.invoicePayload } });
  if (!order || input.telegramUserId !== order.payerTelegramUserId.toString()) throw new BadRequestException('Telegram payer mismatch');
  const payment: Payment = { ...input.payment, telegramUserId: input.telegramUserId };
  if (!validateTelegramStarsSuccessfulPayment(order, payment)) throw new BadRequestException('Payment does not match pending test order');
  if (order.status === 'PAID') return { status: 'PAID', duplicate: true };
  const changed = await prisma.telegramStarsPayment.updateMany({
    where: { id: order.id, status: 'PENDING', telegramPaymentChargeId: null },
    data: { status: 'PAID', telegramPaymentChargeId: payment.telegramPaymentChargeId, paidAt: new Date() },
  });
  if (!changed.count) {
    const current = await prisma.telegramStarsPayment.findUnique({ where: { id: order.id } });
    if (current?.status === 'PAID' && current.telegramPaymentChargeId === input.payment.telegramPaymentChargeId) return { status: 'PAID', duplicate: true };
    throw new BadRequestException('Payment order changed');
  }
  return { status: 'PAID', duplicate: false };
}

@Controller('telegram-stars')
export class TelegramStarsController {
  @Post('test-invoice')
  async createTestInvoice(@Headers() headers: Record<string, string | undefined>) {
    const user = await authenticatedUser(headers);
    const userId = user.id;
    const payload = randomUUID();
    const order = await prisma.telegramStarsPayment.create({ data: {
      invoicePayload: payload, userId, payerTelegramUserId: user.telegramUserId,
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
    const changed = await prisma.telegramStarsPayment.updateMany({ where: { id: body.paymentId, userId, status: 'PENDING' }, data: { status: 'CANCELLED' } });
    if (!changed.count) throw new NotFoundException('Pending test transaction not found');
    return { status: 'CANCELLED' };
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
      await prisma.telegramStarsPayment.updateMany({ where: { id: order.id, status: { in: ['PAID', 'REFUND_PENDING'] } }, data: { status: 'REFUNDED', refundedAt: new Date() } });
      return { status: 'REFUNDED', reconciled: true };
    }
    const retryBefore = new Date(Date.now() - 30_000);
    const claimed = await prisma.telegramStarsPayment.updateMany({
      where: { id: order.id, OR: [{ status: 'PAID' }, { status: 'REFUND_PENDING', updatedAt: { lt: retryBefore } }] },
      data: { status: 'REFUND_PENDING', updatedAt: new Date() },
    });
    if (!claimed.count) {
      const confirmed = await findTestRefund(order);
      if (confirmed) await prisma.telegramStarsPayment.updateMany({ where: { id: order.id, status: 'REFUND_PENDING' }, data: { status: 'REFUNDED', refundedAt: new Date() } });
      const current = await prisma.telegramStarsPayment.findUnique({ where: { id: order.id }, select: { status: true } });
      return { status: current?.status ?? 'REFUND_PENDING', reconciled: current?.status === 'REFUNDED' };
    }
    await telegramTestApi('refundStarPayment', { user_id: order.payerTelegramUserId.toString(), telegram_payment_charge_id: order.telegramPaymentChargeId });
    const refund = await findTestRefund(order);
    if (refund) await prisma.telegramStarsPayment.updateMany({ where: { id: order.id, status: 'REFUND_PENDING' }, data: { status: 'REFUNDED', refundedAt: new Date() } });
    const current = await prisma.telegramStarsPayment.findUnique({ where: { id: order.id }, select: { status: true } });
    return { status: current?.status ?? 'REFUND_PENDING', reconciled: current?.status === 'REFUNDED' };
  }

  @Post('internal/pre-checkout')
  async preCheckout(@Headers() headers: Record<string, string | undefined>, @Body() body: { updateId?: number; query?: { id?: string; telegramUserId?: string; currency?: string; totalAmount?: number; invoicePayload?: string } }) {
    if (!telegramStarsTestMode() || !process.env.TELEGRAM_WEBHOOK_SECRET || headers['x-telegram-webhook-secret'] !== process.env.TELEGRAM_WEBHOOK_SECRET) throw new UnauthorizedException();
    const query = body?.query;
    if (!query?.invoicePayload || !query.telegramUserId || !query.currency) return { ok: false };
    const order = await prisma.telegramStarsPayment.findUnique({ where: { invoicePayload: query.invoicePayload } });
    return { ok: validateTelegramStarsPreCheckout(order, { invoicePayload: query.invoicePayload, telegramUserId: query.telegramUserId, currency: query.currency, totalAmount: query.totalAmount as number }) };
  }

  @Post('internal/successful-payment')
  async successfulPayment(@Headers() headers: Record<string, string | undefined>, @Body() body: { updateId?: number; telegramUserId?: string; payment?: Omit<Payment, 'telegramUserId'> }) {
    if (!telegramStarsTestMode() || !process.env.TELEGRAM_WEBHOOK_SECRET || headers['x-telegram-webhook-secret'] !== process.env.TELEGRAM_WEBHOOK_SECRET) throw new UnauthorizedException();
    if (!body?.payment || !body.telegramUserId) throw new BadRequestException('Payment proof required');
    return recordSuccessfulPayment({ updateId: body.updateId as number, telegramUserId: body.telegramUserId, payment: body.payment });
  }
}
