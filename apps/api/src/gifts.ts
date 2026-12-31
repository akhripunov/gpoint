import { BadRequestException, Body, ConflictException, Controller, Get, Headers, HttpException, NotFoundException, Param, Post, Query, UnauthorizedException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { paymentSupportUrl, paymentTermsUrl } from './payment-support.js';
import { giftPurchaseEnvironment, giftOrderAuthorized } from './gift-policy.js';
import { paymentPilotOwner, productionMonetizationConfigured, telegramIdentityFingerprint } from './monetization-environment.js';
import { resolveVerifiedTelegramProductionSession } from './session.js';
import { GIFT_CATALOG, GIFT_PILOT_ITEM, GIFT_MAX_STARS, giftSnapshot } from './gift-ledger.js';
import { authenticatedTelegramStarsTestUser, telegramTestApi, TelegramStarsController } from './telegram-stars.js';
import { FixedWindowRateLimiter } from './rate-limit.js';

const prisma = new PrismaClient();
const limiter = new FixedWindowRateLimiter(10, 60_000);
type CreateGift = { requestId?: string; recipientCreatorId?: string; giftId?: string; customAmount?: number; source?: string };

function publicOrder(order: { id: string; giftId: string; giftName: string; amountStars: number; deliveryStatus: string; invoiceUrl: string | null; payment: { id: string; status: string }; createdAt: Date; environment: string }) {
  return { id: order.id, giftId: order.giftId, giftName: order.giftName, amountStars: order.amountStars,
    status: order.payment.status, deliveryStatus: order.deliveryStatus, invoiceUrl: order.invoiceUrl,
    createdAt: order.createdAt.toISOString(), paymentId: order.payment.id, environment: order.environment };
}
const includePayment = { payment: { select: { id: true, status: true } } } as const;

async function giftUser(headers: Record<string, string | undefined>) {
  if (!productionMonetizationConfigured()) return authenticatedTelegramStarsTestUser(headers);
  const id = resolveVerifiedTelegramProductionSession(headers.authorization?.replace(/^Bearer\s+/i, ''),
    telegramIdentityFingerprint(process.env.TELEGRAM_BOT_TOKEN!));
  const user = id ? await prisma.user.findUnique({ where: { id }, select: { id: true, telegramUserId: true } }) : null;
  if (!user) throw new NotFoundException();
  return user;
}
function giftToken(environment: 'TEST' | 'PRODUCTION') {
  return environment === 'TEST' ? process.env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN : process.env.TELEGRAM_BOT_TOKEN;
}
@Controller('gifts')
export class GiftsController {
  @Get('catalog')
  async catalog(@Headers() headers: Record<string, string | undefined>) {
    const user = await giftUser(headers);
    const environment = giftPurchaseEnvironment(user.telegramUserId.toString());
    if (!environment) throw new NotFoundException();
    const pilot = environment === 'PRODUCTION' && paymentPilotOwner(user.telegramUserId.toString());
    return { environment, supportUrl: paymentSupportUrl(), termsUrl: paymentTermsUrl(), maxStars: GIFT_MAX_STARS, stepStars: 5,
      items: pilot ? [GIFT_PILOT_ITEM] : GIFT_CATALOG.filter(g => g.available) };
  }

  @Post('orders')
  async create(@Headers() headers: Record<string, string | undefined>, @Body() body: CreateGift) {
    const user = await giftUser(headers);
    const environment = giftPurchaseEnvironment(user.telegramUserId.toString());
    const token = environment ? giftToken(environment) : null;
    if (!token || !environment) throw new NotFoundException();
    if (!body || typeof body.requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(body.requestId) ||
        typeof body.recipientCreatorId !== 'string' || !['chat', 'profile'].includes(body.source ?? '') ||
        typeof body.giftId !== 'string' || Object.keys(body).some(k => !['requestId','recipientCreatorId','giftId','customAmount','source'].includes(k))) {
      throw new BadRequestException('Invalid gift order');
    }
    if (environment === 'PRODUCTION' && paymentPilotOwner(user.telegramUserId.toString()) && body.giftId !== GIFT_PILOT_ITEM.id) {
      throw new NotFoundException();
    }
    let snapshot: ReturnType<typeof giftSnapshot>;
    try { snapshot = giftSnapshot(body.giftId, body.customAmount, environment === 'PRODUCTION' &&
      paymentPilotOwner(user.telegramUserId.toString())); } catch { throw new BadRequestException('Invalid gift or amount'); }
    if (!limiter.allow(user.id)) throw new HttpException('Too many gift orders', 429);
    const creator = await prisma.creator.findFirst({
      where: { id: body.recipientCreatorId, profile: { status: 'APPROVED', isTestPersona: false }, NOT: { owners: { some: { userId: user.id } } } },
      select: { id: true, displayName: true },
    });
    if (!creator) throw new NotFoundException('Recipient unavailable');
    let conversationRef: string | null = null;
    if (body.source === 'chat') {
      const relationship = await prisma.erosRelationshipMapping.findUnique({ where: { userId_creatorId: { userId: user.id, creatorId: creator.id } }, select: { instanceId: true } });
      if (!relationship) throw new NotFoundException('Conversation unavailable');
      conversationRef = relationship.instanceId;
    }
    const match = (order: { recipientCreatorId: string; giftId: string; amountStars: number; source: string }) =>
      order.recipientCreatorId === creator.id && order.giftId === snapshot.giftId && order.amountStars === snapshot.amountStars && order.source === body.source;
    if (snapshot.contractVersion === 'tips-pilot-v1') {
      const previous = await prisma.giftOrder.findFirst({ where: { senderId: user.id, contractVersion: 'tips-pilot-v1' }, select: { requestId: true } });
      if (previous && previous.requestId !== body.requestId) throw new ConflictException('Payment pilot gift already used');
    }
    let order = await prisma.giftOrder.findUnique({ where: { senderId_requestId: { senderId: user.id, requestId: body.requestId } }, include: includePayment });
    if (!order) {
      try {
        order = await prisma.$transaction(async tx => {
          if (snapshot.contractVersion === 'tips-pilot-v1' &&
              await tx.giftOrder.findFirst({ where: { senderId: user.id, contractVersion: 'tips-pilot-v1' }, select: { id: true } })) {
            throw new ConflictException('Payment pilot gift already used');
          }
          const payment = await tx.telegramStarsPayment.create({ data: { invoicePayload: 'gift_' + randomUUID(), userId: user.id,
            payerTelegramUserId: user.telegramUserId, expectedAmountStars: snapshot.amountStars, currency: 'XTR', status: 'PENDING' } });
          return tx.giftOrder.create({ data: { ...snapshot, requestId: body.requestId!, paymentId: payment.id, senderId: user.id,
            recipientCreatorId: creator.id, payerTelegramUserId: user.telegramUserId, source: body.source!, conversationRef,
            environment, botIdentity: createHash('sha256').update(token).digest('hex') }, include: includePayment });
        }, { isolationLevel: 'Serializable' });
        console.info('GIFT_ORDER_CREATED', { orderId: order.id });
      } catch (error) {
        // A concurrent request may have won the unique sender/requestId constraint.
        order = await prisma.giftOrder.findUnique({ where: { senderId_requestId: { senderId: user.id, requestId: body.requestId } }, include: includePayment });
        if (!order && snapshot.contractVersion === 'tips-pilot-v1' &&
            await prisma.giftOrder.findFirst({ where: { senderId: user.id, contractVersion: 'tips-pilot-v1' }, select: { id: true } })) {
          throw new ConflictException('Payment pilot gift already used');
        }
        if (!order) throw error;
      }
    }
    if (!match(order)) throw new ConflictException('Request ID already used for a different gift');
    if (order.environment !== environment || order.botIdentity !== createHash('sha256').update(token).digest('hex')) throw new ConflictException('Telegram test bot changed');
    if (!order.invoiceUrl && order.payment.status === 'PENDING') {
      const payment = await prisma.telegramStarsPayment.findUniqueOrThrow({ where: { id: order.paymentId } });
      const api = environment === 'TEST' ? telegramTestApi : (await import('./telegram-stars.js')).telegramPremiumApi;
      const url = await api('createInvoiceLink', { title: `GPoint · ${order.giftName}`,
        description: `${order.giftName} for ${creator.displayName}`.slice(0, 255), payload: payment.invoicePayload,
        provider_token: '', currency: 'XTR', prices: [{ label: order.giftName, amount: order.amountStars }] });
      if (typeof url !== 'string' || !/^https:\/\/(?:t\.me|telegram\.me)\//.test(url)) throw new BadRequestException('Invalid Telegram invoice');
      order = await prisma.giftOrder.update({ where: { id: order.id }, data: { invoiceUrl: url }, include: includePayment });
      console.info('GIFT_INVOICE_CREATED', { orderId: order.id });
    }
    return publicOrder(order);
  }

  @Get('orders/:id')
  async status(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string) {
    const user = await giftUser(headers);
    const order = await prisma.giftOrder.findFirst({ where: { id, senderId: user.id }, include: includePayment });
    if (!order || !giftOrderAuthorized(order)) throw new NotFoundException();
    return publicOrder(order);
  }

  @Post('orders/:id/refund')
  async refund(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string) {
    const user = await giftUser(headers);
    const order = await prisma.giftOrder.findFirst({ where: { id, senderId: user.id }, select: { paymentId: true } });
    if (!order || productionMonetizationConfigured()) throw new NotFoundException();
    return new TelegramStarsController().refundTestPayment(headers, { paymentId: order.paymentId });
  }

  @Post('admin/:id/refund')
  async refundProduction(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string) {
    if (!productionMonetizationConfigured() || process.env.GPOINT_GIFTS_REFUNDS_APPROVED !== 'true') throw new NotFoundException();
    const actor = resolveVerifiedTelegramProductionSession(headers.authorization?.replace(/^Bearer\s+/i, ''),
      telegramIdentityFingerprint(process.env.TELEGRAM_BOT_TOKEN!));
    if (!actor || !await prisma.userRole.findUnique({ where: { userId_role: { userId: actor, role: 'ADMIN' } } })) throw new UnauthorizedException();
    const order = await prisma.giftOrder.findUnique({ where: { id }, include: { payment: true } });
    if (!order || order.environment !== 'PRODUCTION' || !giftOrderAuthorized(order) ||
        order.payment.userId !== order.senderId || order.payment.payerTelegramUserId !== order.payerTelegramUserId ||
        order.payment.expectedAmountStars !== order.amountStars || !order.payment.telegramPaymentChargeId) throw new NotFoundException();
    if (order.payment.status === 'REFUNDED') return { status: 'REFUNDED' };
    const payer = Number(order.payerTelegramUserId);
    if (!Number.isSafeInteger(payer) || payer <= 0) throw new BadRequestException();
    const claim = await prisma.telegramStarsPayment.updateMany({ where: { id: order.paymentId, status: 'PAID' }, data: { status: 'REFUND_PENDING' } });
    if (!claim.count) return { status: 'REFUND_PENDING' };
    const { telegramPremiumApi } = await import('./telegram-stars.js');
    const result = await telegramPremiumApi('refundStarPayment', { user_id: payer, telegram_payment_charge_id: order.payment.telegramPaymentChargeId });
    if (result !== true) throw new ConflictException('Refund confirmation required');
    const { confirmRefund } = await import('./telegram-stars.js');
    await confirmRefund(order.paymentId);
    return { status: 'REFUNDED' };
  }

  @Get('events')
  async events(@Headers() headers: Record<string, string | undefined>, @Query('creatorId') creatorId?: string, @Query('cursor') cursor?: string) {
    const user = await giftUser(headers);
    if (!creatorId) throw new BadRequestException('Creator required');
    const orders = await prisma.giftOrder.findMany({ where: { senderId: user.id, recipientCreatorId: creatorId,
      environment: productionMonetizationConfigured() ? 'PRODUCTION' : 'TEST', deliveryStatus: { in: ['DELIVERED', 'REFUNDED'] } },
      orderBy: [{ deliveredAt: 'desc' }, { id: 'desc' }], take: 51,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, giftId: true, giftName: true, amountStars: true, deliveredAt: true, deliveryStatus: true, reactionStatus: true, reactionText: true, reactionAt: true } });
    const page = orders.slice(0, 50);
    return { items: page.map(o => ({ id: o.id, giftId: o.giftId, giftName: o.giftName, amountStars: o.amountStars,
      occurredAt: o.deliveredAt?.toISOString(), status: o.deliveryStatus === 'REFUNDED' ? 'refunded' : 'confirmed',
      reactionPending: o.deliveryStatus === 'DELIVERED' && ['PENDING', 'GENERATING'].includes(o.reactionStatus ?? ''),
      ...(o.deliveryStatus === 'DELIVERED' && o.reactionStatus === 'READY' && o.reactionText && o.reactionAt
        ? { reaction: { text: o.reactionText, occurredAt: o.reactionAt.toISOString() } } : {}) })),
      nextCursor: orders.length > 50 ? page.at(-1)!.id : null };
  }

  @Get('creator-tips')
  async creatorTips(@Headers() headers: Record<string, string | undefined>, @Query('cursor') cursor?: string) {
    const user = await giftUser(headers);
    const owner = await prisma.creatorOwner.findFirst({ where: { userId: user.id, role: 'OWNER', creator: { profile: { isTestPersona: false } } }, select: { creatorId: true } });
    if (!owner) throw new NotFoundException();
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const environment = productionMonetizationConfigured() ? 'PRODUCTION' : 'TEST';
    const where = { creatorId: owner.creatorId, environment, source: 'TIPS' };
    const giftWhere = { recipientCreatorId: owner.creatorId, environment, deliveryStatus: 'DELIVERED', deliveredAt: { gte: start } };
    const [month, lifetime, gifts, supporters, received, entries] = await Promise.all([
      prisma.giftLedgerEntry.aggregate({ where: { ...where, createdAt: { gte: start } }, _sum: { amountStars: true } }),
      prisma.giftLedgerEntry.aggregate({ where, _sum: { amountStars: true } }),
      prisma.giftOrder.aggregate({ where: giftWhere, _count: true, _sum: { amountStars: true } }),
      prisma.giftOrder.findMany({ where: giftWhere, distinct: ['senderId'], select: { senderId: true } }),
      prisma.giftOrder.findMany({ where: { recipientCreatorId: owner.creatorId, environment: productionMonetizationConfigured() ? 'PRODUCTION' : 'TEST', deliveryStatus: { in: ['DELIVERED', 'REFUNDED'] } },
        orderBy: [{ deliveredAt: 'desc' }, { id: 'desc' }], take: 21, select: { id: true, giftId: true, giftName: true, amountStars: true, creatorStars: true, deliveredAt: true, deliveryStatus: true } }),
      prisma.giftLedgerEntry.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 21,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), select: { id: true, operation: true, amountStars: true, createdAt: true } }),
    ]);
    const page = entries.slice(0, 20);
    return { environment, thisMonthStars: month._sum.amountStars ?? 0, lifetimeStars: lifetime._sum.amountStars ?? 0,
      withdrawableStars: null, giftsReceived: gifts._count, uniqueSupporters: supporters.length,
      averageGiftValue: gifts._count ? (gifts._sum.amountStars ?? 0) / gifts._count : null,
      received: received.slice(0, 20).map(g => ({ id: g.id, giftId: g.giftId, giftName: g.giftName, amountStars: g.amountStars, creatorStars: g.creatorStars,
        occurredAt: g.deliveredAt?.toISOString(), status: g.deliveryStatus })),
      items: page.map(e => ({ id: e.id, operation: e.operation, amountStars: e.amountStars, occurredAt: e.createdAt.toISOString() })),
      nextCursor: entries.length > 20 ? page.at(-1)!.id : null };
  }
}
