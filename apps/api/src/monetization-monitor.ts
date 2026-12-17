import { Controller, Get, Headers, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { resolveVerifiedTelegramProductionSession } from './session.js';
import { productionMonetizationConfigured, telegramIdentityFingerprint } from './monetization-environment.js';

const db = new PrismaClient();
// Aggregate-only operator view. No payer identifiers, proofs or secrets are returned.
export async function monetizationHealth(now = new Date()) {
  const [pendingProofs, oldProofs, refundPending, reconciliation, pendingRewards, financialEvents] = await Promise.all([
    db.premiumPaymentInbox.count({ where: { processedAt: null } }),
    db.premiumPaymentInbox.count({ where: { processedAt: null, receivedAt: { lt: new Date(now.getTime() - 300000) } } }),
    db.telegramStarsPayment.count({ where: { status: 'REFUND_PENDING' } }),
    db.giftReconciliationIssue.count({ where: { resolvedAt: null } }),
    db.userReferral.count({ where: { status: 'REWARD_PENDING' } }),
    db.premiumFinancialEvent.count(),
  ]);
  return { pendingProofs, oldProofs, refundPending, reconciliation, pendingRewards, financialEvents,
    critical: oldProofs > 0 || refundPending > 0 || reconciliation > 0,
    observedAt: now.toISOString() };
}
@Controller('admin/monetization')
export class MonetizationMonitorController {
  @Get('health') async health(@Headers() headers: Record<string, string | undefined>) {
    if (!productionMonetizationConfigured()) throw new UnauthorizedException();
    const userId = resolveVerifiedTelegramProductionSession(headers.authorization?.replace(/^Bearer\s+/i, ''),
      telegramIdentityFingerprint(process.env.TELEGRAM_BOT_TOKEN!));
    if (!userId || !await db.userRole.findUnique({ where: { userId_role: { userId, role: 'ADMIN' } } })) throw new UnauthorizedException();
    return monetizationHealth();
  }
}
