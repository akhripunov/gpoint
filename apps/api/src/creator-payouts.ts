import { reconcileCreatorReferralsForOwner } from './creator-referrals.js';
import { BadRequestException, Body, ConflictException, Controller, Get, Headers, NotFoundException, Param, Post, UnauthorizedException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { productionMonetizationConfigured, telegramIdentityFingerprint } from './monetization-environment.js';
import { resolveVerifiedTelegramProductionSession } from './session.js';

type Tx = Prisma.TransactionClient;
type Payout = { id: string; creatorId: string; requestKey: string; amountNano: bigint; contractId: string; status: string; externalReferenceHash: string | null };
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export function payoutAvailability(balance: bigint, committed: bigint) {
  if (committed < 0n) throw new RangeError('INVALID_COMMITMENT');
  const net = balance - committed;
  return { available: net > 0n ? net : 0n, debt: net < 0n ? -net : 0n };
}
export function payoutContract(env: NodeJS.ProcessEnv = process.env) {
  const id = env.GPOINT_PAYOUT_CONTRACT_ID ?? '', minimum = env.GPOINT_PAYOUT_MIN_NANOSTARS ?? '';
  if (env.GPOINT_PAYOUT_REQUESTS !== 'true' || !/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !/^[1-9]\d{0,17}$/.test(minimum)) return null;
  return { id, minimum: BigInt(minimum) };
}
async function serial<T>(db: PrismaClient, fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 0;; attempt++) {
    try { return await db.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }); }
    catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError) || !['P2034','P2002','P2010'].includes(e.code) ||
          (e.code === 'P2010' && !['40001','23505'].includes(String(e.meta?.code))) || attempt >= 8) throw e;
      await new Promise(resolve => setTimeout(resolve, (attempt + 1) * 7));
    }
  }
}
async function balance(tx: Tx, creatorId: string) {
  await reconcileCreatorReferralsForOwner(tx, creatorId);
  const rows = await tx.$queryRaw<{ earned: bigint; committed: bigint }[]>`
    SELECT
      COALESCE((SELECT SUM(e."amountNano") FROM "PremiumFinancialEvent" e
        JOIN "PremiumSubscriptionPeriod" p ON p.id = e."periodId"
        JOIN "PremiumSubscription" s ON s.id = p."subscriptionId"
        WHERE e."recipientId" = ${creatorId} AND e.kind IN ('CREATOR_CREDIT','CREATOR_REVERSAL')
          AND s."authorizationEnvironment" = 'production'), 0)::bigint +
      COALESCE((SELECT SUM(e."amountStars"::bigint * 1000000000) FROM "GiftLedgerEntry" e JOIN "GiftReceipt" r ON r."orderId" = e."orderId"
        WHERE e."creatorId" = ${creatorId} AND e.environment = 'PRODUCTION' AND e."recipientKind" = 'CREATOR'), 0)::bigint +
      COALESCE((SELECT SUM(c."amountNano") FROM "CreatorReferralCommission" c
        JOIN "CreatorReferralAttribution" a ON a.id = c."attributionId"
        WHERE a."inviterCreatorId" = ${creatorId} AND a.environment = 'PRODUCTION'), 0)::bigint AS earned,
      COALESCE((SELECT SUM("amountNano") FROM "CreatorPayout"
        WHERE "creatorId" = ${creatorId} AND status IN ('RESERVED','PROCESSING','PAID')), 0)::bigint AS committed
  `;
  return rows[0]!;
}
function publicPayout(p: Payout) {
  return { id: p.id, amountNanoStars: p.amountNano.toString(), contractId: p.contractId, status: p.status };
}
async function findPayout(tx: Tx, id: string) {
  const rows = await tx.$queryRaw<Payout[]>`SELECT * FROM "CreatorPayout" WHERE id = ${id}`;
  if (!rows[0]) throw new NotFoundException();
  return rows[0];
}
async function event(tx: Tx, payoutId: string, kind: string, actorId: string) {
  await tx.$executeRaw`INSERT INTO "CreatorPayoutEvent" (id, "payoutId", kind, "actorId")
    VALUES (${randomUUID()}, ${payoutId}, ${kind}, ${actorId})`;
}
export async function creatorPayoutBalance(db: PrismaClient, creatorId: string) {
  return serial(db, async tx => {
    const b = await balance(tx, creatorId);
    const a = payoutAvailability(b.earned, b.committed);
    const rows = await tx.$queryRaw<Payout[]>`SELECT * FROM "CreatorPayout" WHERE "creatorId" = ${creatorId}
      ORDER BY "createdAt" DESC, id DESC LIMIT 50`;
    return { availableNanoStars: a.available.toString(), debtNanoStars: a.debt.toString(), history: rows.map(publicPayout) };
  });
}
export async function reserveCreatorPayout(db: PrismaClient, creatorId: string, actorId: string, requestKey: string,
  amount: bigint, contract: { id: string; minimum: bigint }) {
  if (!/^[a-zA-Z0-9_-]{8,100}$/.test(requestKey) || amount < contract.minimum || amount > 9223372036854775807n)
    throw new BadRequestException('Invalid payout request');
  return serial(db, async tx => {
    const previous = await tx.$queryRaw<Payout[]>`SELECT * FROM "CreatorPayout" WHERE "creatorId" = ${creatorId} AND "requestKey" = ${requestKey}`;
    if (previous[0]) {
      if (previous[0].amountNano !== amount || previous[0].contractId !== contract.id) throw new ConflictException('Request key reused');
      return publicPayout(previous[0]);
    }
    const b = await balance(tx, creatorId);
    if (amount > payoutAvailability(b.earned, b.committed).available) throw new ConflictException('Insufficient confirmed balance');
    const id = randomUUID();
    await tx.$executeRaw`INSERT INTO "CreatorPayout" (id, "creatorId", "requestKey", "amountNano", "contractId", "updatedAt")
      VALUES (${id}, ${creatorId}, ${requestKey}, ${amount}, ${contract.id}, CURRENT_TIMESTAMP)`;
    await event(tx, id, 'RESERVED', actorId);
    return publicPayout(await findPayout(tx, id));
  });
}
// Operations record an independently verified external settlement. They never send funds.
export async function transitionCreatorPayout(db: PrismaClient, id: string, actorId: string,
  next: 'PROCESSING' | 'PAID' | 'CANCELLED', reference?: string, confirmedFailure = false, contractId?: string) {
  if (next === 'PAID' && (!reference || !/^[a-zA-Z0-9:_-]{8,200}$/.test(reference))) throw new BadRequestException('Settlement reference required');
  const hash = reference ? digest(reference) : null;
  return serial(db, async tx => {
    const p = await findPayout(tx, id);
    if (p.status === next) {
      if (next === 'PAID' && p.externalReferenceHash !== hash) throw new ConflictException('Settlement reference differs');
      return publicPayout(p);
    }
    if ((next === 'PROCESSING' && p.status !== 'RESERVED') ||
        (next === 'PAID' && p.status !== 'PROCESSING') ||
        (next === 'CANCELLED' && !['RESERVED','PROCESSING'].includes(p.status)) ||
        (next === 'CANCELLED' && p.status === 'PROCESSING' && !confirmedFailure)) throw new ConflictException('Invalid payout transition');
    if (next === 'PROCESSING') {
      if (!contractId || contractId !== p.contractId) throw new ConflictException('Payout contract mismatch');
      const b = await balance(tx, p.creatorId);
      // A refund may have reduced the balance since reservation.
      if (b.earned < b.committed) throw new ConflictException('Payout requires balance review');
    }
    await tx.$executeRaw`UPDATE "CreatorPayout" SET status = ${next}, "externalReferenceHash" = ${next === 'PAID' ? hash : null},
      "updatedAt" = CURRENT_TIMESTAMP WHERE id = ${id}`;
    await event(tx, id, next, actorId);
    return publicPayout(await findPayout(tx, id));
  });
}
const db = new PrismaClient();
async function verifiedUser(headers: Record<string, string | undefined>) {
  if (!productionMonetizationConfigured()) throw new UnauthorizedException();
  const id = resolveVerifiedTelegramProductionSession(headers.authorization?.replace(/^Bearer\s+/i, ''), telegramIdentityFingerprint(process.env.TELEGRAM_BOT_TOKEN!));
  if (!id) throw new UnauthorizedException();
  return id;
}
@Controller('creator/me/payouts')
export class CreatorPayoutController {
  private async owner(headers: Record<string, string | undefined>) {
    const userId = await verifiedUser(headers);
    const owner = await db.creatorOwner.findFirst({ where: { userId, role: 'OWNER', creator: { profile: { status: 'APPROVED', isTestPersona: false } } }, select: { creatorId: true } });
    if (!owner) throw new NotFoundException();
    return { userId, creatorId: owner.creatorId };
  }
  @Get() async summary(@Headers() headers: Record<string, string | undefined>) {
    const { creatorId } = await this.owner(headers);
    const contract = payoutContract();
    return { requestsAvailable: Boolean(contract), minimumNanoStars: contract?.minimum.toString() ?? null, ...await creatorPayoutBalance(db, creatorId) };
  }
  @Post() async request(@Headers() headers: Record<string, string | undefined>, @Body() body: { requestKey?: string; amountNanoStars?: string }) {
    const { creatorId, userId } = await this.owner(headers);
    const contract = payoutContract();
    if (!contract) throw new NotFoundException();
    if (typeof body?.amountNanoStars !== 'string' || !/^[1-9]\d{0,18}$/.test(body.amountNanoStars) || typeof body.requestKey !== 'string') throw new BadRequestException();
    return reserveCreatorPayout(db, creatorId, userId, body.requestKey, BigInt(body.amountNanoStars), contract);
  }
  @Get('admin/queue') async queue(@Headers() headers: Record<string, string | undefined>) {
    const actor = await verifiedUser(headers);
    if (!await db.userRole.findUnique({ where: { userId_role: { userId: actor, role: 'ADMIN' } } })) throw new UnauthorizedException();
    const rows = await db.$queryRaw<Payout[]>`SELECT * FROM "CreatorPayout" WHERE status IN ('RESERVED','PROCESSING')
      ORDER BY "createdAt", id LIMIT 100`;
    return rows.map(p => ({ ...publicPayout(p), creatorId: p.creatorId }));
  }
  @Post('admin/:id') async settle(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string,
    @Body() body: { status?: string; externalReference?: string; confirmedFailure?: boolean }) {
    const actor = await verifiedUser(headers);
    if (!await db.userRole.findUnique({ where: { userId_role: { userId: actor, role: 'ADMIN' } } })) throw new UnauthorizedException();
    const contract = payoutContract();
    if (body?.status === 'PROCESSING' && !contract) throw new NotFoundException();
    if (!['PROCESSING','PAID','CANCELLED'].includes(body?.status ?? '')) throw new BadRequestException();
    return transitionCreatorPayout(db, id, actor, body.status as 'PROCESSING' | 'PAID' | 'CANCELLED', body.externalReference, body.confirmedFailure === true, contract?.id);
  }
}
