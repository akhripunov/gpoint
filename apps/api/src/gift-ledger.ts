import type { Prisma } from '@prisma/client';

export const GIFT_CONTRACT = 'tips-v1';
export const GIFT_PILOT_CONTRACT = 'tips-pilot-v1';
export const GIFT_PILOT_ITEM = { id: 'pilot', iconId: 'heart', name: 'Test gift', amountStars: 1, available: true, sortOrder: 6, priceVersion: 'pilot-v1' } as const;
export const GIFT_MAX_STARS = 10_000;
export const GIFT_CATALOG = [
  { id: 'heart', iconId: 'heart', name: 'Heart', amountStars: 50, available: true, sortOrder: 1, priceVersion: 'v1' },
  { id: 'rose', iconId: 'rose', name: 'Rose', amountStars: 100, available: true, sortOrder: 2, priceVersion: 'v1' },
  { id: 'teddy', iconId: 'teddy', name: 'Teddy', amountStars: 500, available: true, sortOrder: 3, priceVersion: 'v1' },
  { id: 'diamond', iconId: 'diamond', name: 'Diamond', amountStars: 1000, available: true, sortOrder: 4, priceVersion: 'v1' },
  { id: 'custom', iconId: 'custom', name: 'Custom amount', amountStars: null, available: true, sortOrder: 5, priceVersion: 'v1' },
] as const;

export function giftShares(amount: number) {
  if (!Number.isSafeInteger(amount) || amount < 5 || amount > GIFT_MAX_STARS || amount % 5 !== 0) throw new RangeError('Invalid gift amount');
  return { creatorStars: amount / 5 * 4, platformStars: amount / 5 };
}

export function giftSnapshot(giftId: string, customAmount?: number, pilot = false) {
  if (giftId === GIFT_PILOT_ITEM.id && pilot && customAmount === undefined) {
    // Round the 80/20 split to whole Stars. The creator receives 1, the platform 0.
    return { giftId, iconId: GIFT_PILOT_ITEM.iconId, giftName: GIFT_PILOT_ITEM.name, amountStars: 1,
      creatorStars: 1, platformStars: 0, priceVersion: GIFT_PILOT_ITEM.priceVersion, contractVersion: GIFT_PILOT_CONTRACT };
  }
  const gift = GIFT_CATALOG.find(item => item.id === giftId && item.available);
  if (!gift || (gift.id !== 'custom' && customAmount !== undefined)) throw new RangeError('Invalid gift');
  const amountStars = gift.id === 'custom' ? customAmount! : gift.amountStars!;
  return { giftId: gift.id, iconId: gift.iconId, giftName: gift.name, amountStars, ...giftShares(amountStars),
    priceVersion: gift.priceVersion, contractVersion: GIFT_CONTRACT };
}

// Called inside the same transaction that changes the payment state.
export async function postGiftLedger(tx: Prisma.TransactionClient, paymentId: string, refund = false, at = new Date()) {
  const order = await tx.giftOrder.findUnique({ where: { paymentId } });
  if (!order) return;
  const payment = await tx.telegramStarsPayment.findUniqueOrThrow({ where: { id: paymentId } });
  if (payment.currency !== 'XTR' || payment.expectedAmountStars !== order.amountStars ||
      payment.userId !== order.senderId || payment.payerTelegramUserId !== order.payerTelegramUserId) throw new Error('GIFT_PAYMENT_MISMATCH');
  const credits = await tx.giftLedgerEntry.findMany({ where: { orderId: order.id, operation: 'CREDIT' } });
  const pilot = order.contractVersion === GIFT_PILOT_CONTRACT && order.giftId === GIFT_PILOT_ITEM.id &&
    order.priceVersion === GIFT_PILOT_ITEM.priceVersion && order.amountStars === 1;
  const shares = pilot ? { creatorStars: 1, platformStars: 0 } : giftShares(order.amountStars);
  if (!['TEST','PRODUCTION'].includes(order.environment) || (!pilot && order.contractVersion !== GIFT_CONTRACT) ||
      shares.creatorStars !== order.creatorStars || shares.platformStars !== order.platformStars) throw new Error('GIFT_CONTRACT_MISMATCH');
  if (refund) {
    if (credits.length !== (pilot ? 1 : 2) || !credits.some(e => e.recipientKind === 'CREATOR' && e.creatorId === order.recipientCreatorId && e.amountStars === order.creatorStars) ||
        (!pilot && !credits.some(e => e.recipientKind === 'PLATFORM' && e.amountStars === order.platformStars))) throw new Error('GIFT_CREDITS_MISSING');
    await tx.giftLedgerEntry.createMany({ data: credits.map(e => ({
      orderId: order.id, recipientKind: e.recipientKind, creatorId: e.creatorId, operation: 'REVERSAL',
      amountStars: -e.amountStars, currency: 'XTR', source: 'TIPS', contractVersion: order.contractVersion,
      environment: order.environment, reversesId: e.id, createdAt: at,
    })) });
    await tx.giftOrder.update({ where: { id: order.id }, data: { deliveryStatus: 'REFUNDED' } });
    console.info('GIFT_LEDGER_REVERSED', { orderId: order.id });
  } else {
    if (credits.length) throw new Error('GIFT_CREDITS_ALREADY_EXIST');
    const common = { orderId: order.id, operation: 'CREDIT', currency: 'XTR', source: 'TIPS',
      contractVersion: order.contractVersion, environment: order.environment, createdAt: at };
    await tx.giftLedgerEntry.createMany({ data: [
      { ...common, recipientKind: 'CREATOR', creatorId: order.recipientCreatorId, amountStars: order.creatorStars },
      ...(order.platformStars > 0 ? [{ ...common, recipientKind: 'PLATFORM', creatorId: null, amountStars: order.platformStars }] : []),
    ] });
    await tx.giftOrder.update({ where: { id: order.id }, data: { deliveryStatus: 'DELIVERED', deliveredAt: at, reactionStatus: 'PENDING' } });
    console.info('GIFT_LEDGER_POSTED', { orderId: order.id });
    console.info('GIFT_EVENT_DELIVERED', { orderId: order.id });
  }
}
