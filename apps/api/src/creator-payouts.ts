import { reconcileCreatorReferralsForOwner } from './creator-referrals.js';
import { BadRequestException, Body, ConflictException, Controller, Get, Headers, NotFoundException, Param, Post, UnauthorizedException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { productionMonetizationConfigured, telegramIdentityFingerprint } from './monetization-environment.js';
import { resolveVerifiedTelegramProductionSession } from './session.js';
import { microUsdt, normalizeTonAddress, tonPayoutPolicy, TON_USDT_MASTER, usdtSettlement, type FeePayer } from './ton-payout-policy.js';

type Tx = Prisma.TransactionClient;
type Payout = { id: string; creatorId: string; requestKey: string; amountNano: bigint; contractId: string; status: string; externalReferenceHash: string | null };
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export function payoutAvailability(balance: bigint, committed: bigint) {
  if (committed < 0n) throw new RangeError('INVALID_COMMITMENT');
  const net = balance - committed;
  return { available: net > 0n ? net : 0n, debt: net < 0n ? -net : 0n };
}
export function payoutContract(env: NodeJS.ProcessEnv = process.env) {
  const policy = tonPayoutPolicy(env);
  return policy ? { ...policy, minimum: 1n } : null;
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
type TonDestination = { destinationRaw: string; minimumMicroUsdt: bigint; conversionPayer: FeePayer; transferPayer: FeePayer };
type TonProof = { transactionHash: string; destination: string; amountMicroUsdt: string; master: string; independentlyVerified: boolean;
  transferFeeNanoTon: string; transferFeeMicroUsdt: string };
async function expense(tx: Tx, id: string, kind: string, currency: string, amount: bigint, equivalent: bigint, actor: string) {
  await tx.$executeRaw`INSERT INTO "CreatorPayoutTonExpense" ("payoutId", kind, currency, amount, "equivalentMicroUsdt", "actorId")
    VALUES (${id}, ${kind}, ${currency}, ${amount}, ${equivalent}, ${actor})`;
}
async function tonDestination(tx: Tx, id: string) {
  return (await tx.$queryRaw<TonDestination[]>`SELECT * FROM "CreatorPayoutTon" WHERE "payoutId" = ${id}`)[0];
}
// An OWNER records the actual released and exchanged funds. Each external
// reference can fund only one payout. No wallet or exchange is called here.
export async function recordTonPayoutQuote(db: PrismaClient, id: string, actor: string, body: {
  releasedNanoStars?: string; grossMicroUsdt?: string; conversionFeeMicroUsdt?: string; transferFeeMicroUsdt?: string;
  exchangedNanoTon?: string; exchangedAt?: string;
  transferFeeNanoTon?: string;
  conversionFeeCurrency?: string; conversionFeeNativeUnits?: string;
  fragmentReference?: string; exchangeReference?: string; telegramFundsAvailable?: boolean; actualExchangeConfirmed?: boolean;
}) {
  const released = microUsdt(body?.releasedNanoStars), gross = microUsdt(body?.grossMicroUsdt);
  const conversion = microUsdt(body?.conversionFeeMicroUsdt), transfer = microUsdt(body?.transferFeeMicroUsdt);
  const tonAmount = microUsdt(body?.exchangedNanoTon);
  const transferTon = microUsdt(body?.transferFeeNanoTon);
  const conversionNative = microUsdt(body?.conversionFeeNativeUnits);
  const exchangedAt = typeof body?.exchangedAt === 'string' ? new Date(body.exchangedAt) : null;
  const reference = (v: unknown) => typeof v === 'string' && /^[a-zA-Z0-9:_-]{8,200}$/.test(v) ? digest(v) : null;
  const fragment = reference(body?.fragmentReference), exchange = reference(body?.exchangeReference);
  if (!released || !gross || conversion === null || transfer === null || transferTon === null || conversionNative === null ||
      !['USDT','TON'].includes(body?.conversionFeeCurrency ?? '') || (body.conversionFeeCurrency === 'USDT' && conversionNative !== conversion) || !tonAmount || !exchangedAt ||
      !Number.isFinite(exchangedAt.getTime()) || exchangedAt.toISOString() !== body.exchangedAt || exchangedAt.getTime() > Date.now() || !fragment || !exchange ||
      body.telegramFundsAvailable !== true || body.actualExchangeConfirmed !== true) throw new BadRequestException('Verified funding and exchange required');
  return serial(db, async tx => {
    const payout = await findPayout(tx, id), ton = await tonDestination(tx, id);
    if (!ton || payout.status !== 'RESERVED' || released !== payout.amountNano) throw new ConflictException('Invalid payout funding');
    let net: bigint;
    try { net = usdtSettlement(gross, conversion, transfer, ton.conversionPayer, ton.transferPayer); }
    catch { throw new BadRequestException('Invalid settlement amounts'); }
    if (net < ton.minimumMicroUsdt) throw new ConflictException('Below approved USDT minimum');
    const previous = await tx.$queryRaw<{ netMicroUsdt: bigint }[]>`SELECT "netMicroUsdt" FROM "CreatorPayoutTonQuote" WHERE "payoutId" = ${id}`;
    if (previous.length) throw new ConflictException('Quote already recorded');
    const used = await tx.$queryRaw<{ payoutId: string }[]>`SELECT "payoutId" FROM "CreatorPayoutTonQuote"
      WHERE "fragmentReferenceHash" = ${fragment} OR "exchangeReferenceHash" = ${exchange}`;
    if (used.length) throw new ConflictException('Funding reference already used');
    await tx.$executeRaw`INSERT INTO "CreatorPayoutTonQuote" ("payoutId", "grossMicroUsdt", "conversionFeeMicroUsdt", "transferFeeMicroUsdt", "transferFeeNanoTon", "netMicroUsdt", "fragmentReferenceHash", "exchangeReferenceHash", "releasedNanoStars", "exchangedNanoTon", "exchangedAt", "actorId", "createdAt")
      VALUES (${id}, ${gross}, ${conversion}, ${transfer}, ${transferTon}, ${net}, ${fragment}, ${exchange}, ${released}, ${tonAmount}, ${body.exchangedAt}::text::timestamp, ${actor}, ${new Date().toISOString()}::text::timestamp)`;
    if (ton.conversionPayer === 'GPOINT') await expense(tx, id, 'CONVERSION', body.conversionFeeCurrency!, conversionNative, conversion, actor);
    return { payoutId: id, netMicroUsdt: net.toString() };
  });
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
    const quotes = await tx.$queryRaw<{ payoutId: string; netMicroUsdt: bigint }[]>`SELECT q."payoutId", q."netMicroUsdt" FROM "CreatorPayoutTonQuote" q
      JOIN "CreatorPayout" p ON p.id = q."payoutId" WHERE p."creatorId" = ${creatorId}`;
    const netByPayout = new Map(quotes.map(q => [q.payoutId, q.netMicroUsdt.toString()]));
    return { availableNanoStars: a.available.toString(), debtNanoStars: a.debt.toString(), history: rows.map(p => ({
      ...publicPayout(p), netMicroUsdt: netByPayout.get(p.id) ?? null })) };
  });
}
export async function reserveCreatorPayout(db: PrismaClient, creatorId: string, actorId: string, requestKey: string,
  amount: bigint, contract: { id: string; minimum: bigint }, ton?: { destinationRaw: string; minimumMicroUsdt: bigint; conversionPayer: FeePayer; transferPayer: FeePayer }) {
  if (!/^[a-zA-Z0-9_-]{8,100}$/.test(requestKey) || amount < contract.minimum || amount > 9223372036854775807n)
    throw new BadRequestException('Invalid payout request');
  return serial(db, async tx => {
    const previous = await tx.$queryRaw<Payout[]>`SELECT * FROM "CreatorPayout" WHERE "creatorId" = ${creatorId} AND "requestKey" = ${requestKey}`;
    if (previous[0]) {
      if (previous[0].amountNano !== amount || previous[0].contractId !== contract.id) throw new ConflictException('Request key reused');
      if (ton) {
        const existing = await tx.$queryRaw<{ destinationRaw: string }[]>`SELECT "destinationRaw" FROM "CreatorPayoutTon" WHERE "payoutId" = ${previous[0].id}`;
        if (existing[0]?.destinationRaw !== ton.destinationRaw) throw new ConflictException('Request destination differs');
      }
      return publicPayout(previous[0]);
    }
    const b = await balance(tx, creatorId);
    if (amount > payoutAvailability(b.earned, b.committed).available) throw new ConflictException('Insufficient confirmed balance');
    const id = randomUUID();
    await tx.$executeRaw`INSERT INTO "CreatorPayout" (id, "creatorId", "requestKey", "amountNano", "contractId", "updatedAt")
      VALUES (${id}, ${creatorId}, ${requestKey}, ${amount}, ${contract.id}, CURRENT_TIMESTAMP)`;
    if (ton) await tx.$executeRaw`INSERT INTO "CreatorPayoutTon" ("payoutId", "destinationRaw", "minimumMicroUsdt", "conversionPayer", "transferPayer")
      VALUES (${id}, ${ton.destinationRaw}, ${ton.minimumMicroUsdt}, ${ton.conversionPayer}, ${ton.transferPayer})`;
    await event(tx, id, 'RESERVED', actorId);
    return publicPayout(await findPayout(tx, id));
  });
}
// Operations record an independently verified external settlement. They never send funds.
export async function transitionCreatorPayout(db: PrismaClient, id: string, actorId: string,
  next: 'PROCESSING' | 'PAID' | 'CANCELLED', reference?: string, confirmedFailure = false, contractId?: string, proof?: TonProof) {
  if (next === 'PAID' && (!reference || !/^[a-zA-Z0-9:_-]{8,200}$/.test(reference))) throw new BadRequestException('Settlement reference required');
  const hash = reference ? digest(reference) : null;
  return serial(db, async tx => {
    const p = await findPayout(tx, id);
    const ton = await tonDestination(tx, id);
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
    if (ton && (next === 'PROCESSING' || next === 'PAID')) {
      const quote = (await tx.$queryRaw<{ netMicroUsdt: bigint; transferFeeMicroUsdt: bigint; transferFeeNanoTon: bigint }[]>`SELECT "netMicroUsdt", "transferFeeMicroUsdt", "transferFeeNanoTon" FROM "CreatorPayoutTonQuote" WHERE "payoutId" = ${id}`)[0];
      if (!quote) throw new ConflictException('Verified available funds and exchange required');
      if (next === 'PAID') {
        const destination = normalizeTonAddress(proof?.destination, 'mainnet');
        const actualFeeTon = microUsdt(proof?.transferFeeNanoTon), actualFeeUsdt = microUsdt(proof?.transferFeeMicroUsdt);
        if (proof?.independentlyVerified !== true || !/^[a-f0-9]{64}$/.test(proof.transactionHash ?? '') ||
            destination !== ton.destinationRaw || normalizeTonAddress(proof.master, 'mainnet') !== normalizeTonAddress(TON_USDT_MASTER, 'mainnet') ||
            microUsdt(proof.amountMicroUsdt) !== quote.netMicroUsdt || reference !== proof.transactionHash ||
            actualFeeTon === null || actualFeeUsdt === null ||
            (ton.transferPayer === 'CREATOR' && (actualFeeTon !== quote.transferFeeNanoTon || actualFeeUsdt !== quote.transferFeeMicroUsdt)))
          throw new BadRequestException('Verified USDT transfer required');
        const used = await tx.$queryRaw<{ payoutId: string }[]>`SELECT "payoutId" FROM "CreatorPayoutTonProof" WHERE "transactionHash" = ${proof.transactionHash}`;
        if (used.length) throw new ConflictException('Settlement transaction already used');
        await tx.$executeRaw`INSERT INTO "CreatorPayoutTonProof" ("payoutId", "transactionHash", "actorId", "createdAt")
          VALUES (${id}, ${proof.transactionHash}, ${actorId}, ${new Date().toISOString()}::text::timestamp)`;
        if (ton.transferPayer === 'GPOINT') await expense(tx, id, 'TRANSFER', 'TON', actualFeeTon, actualFeeUsdt, actorId);
      }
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
async function verifiedOperator(headers: Record<string, string | undefined>) {
  const actor = await verifiedUser(headers);
  const allowed = (process.env.GPOINT_PAYOUT_OPERATOR_USER_IDS ?? '').split(',').map(s => s.trim());
  if (!allowed.includes(actor) || !await db.userRole.findUnique({ where: { userId_role: { userId: actor, role: 'ADMIN' } } })) throw new UnauthorizedException();
  return actor;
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
    return { requestsAvailable: Boolean(contract), minimumNanoStars: null, minimumMicroUsdt: contract?.minimumMicroUsdt.toString() ?? null,
      processingBusinessDays: contract?.processingBusinessDays ?? null, ...await creatorPayoutBalance(db, creatorId) };
  }
  @Post() async request(@Headers() headers: Record<string, string | undefined>, @Body() body: { requestKey?: string; amountNanoStars?: string; destination?: string; confirmedTonMainnet?: boolean }) {
    const { creatorId, userId } = await this.owner(headers);
    const contract = payoutContract();
    if (!contract) throw new NotFoundException();
    if (typeof body?.amountNanoStars !== 'string' || !/^[1-9]\d{0,18}$/.test(body.amountNanoStars) || typeof body.requestKey !== 'string') throw new BadRequestException();
    const destinationRaw = normalizeTonAddress(body.destination, 'mainnet');
    if (!destinationRaw || body.confirmedTonMainnet !== true) throw new BadRequestException('Confirm TON mainnet destination');
    return reserveCreatorPayout(db, creatorId, userId, body.requestKey, BigInt(body.amountNanoStars), contract,
      { destinationRaw, minimumMicroUsdt: contract.minimumMicroUsdt, conversionPayer: contract.conversionPayer, transferPayer: contract.transferPayer });
  }
  @Get('admin/queue') async queue(@Headers() headers: Record<string, string | undefined>) {
    await verifiedOperator(headers);
    const rows = await db.$queryRaw<Payout[]>`SELECT * FROM "CreatorPayout" WHERE status IN ('RESERVED','PROCESSING')
      ORDER BY "createdAt", id LIMIT 100`;
    return Promise.all(rows.map(async p => {
      const ton = (await db.$queryRaw<{ destinationRaw: string; minimumMicroUsdt: bigint }[]>`SELECT * FROM "CreatorPayoutTon" WHERE "payoutId" = ${p.id}`)[0];
      const quote = (await db.$queryRaw<{ netMicroUsdt: bigint }[]>`SELECT "netMicroUsdt" FROM "CreatorPayoutTonQuote" WHERE "payoutId" = ${p.id}`)[0];
      return { ...publicPayout(p), creatorId: p.creatorId, destination: ton?.destinationRaw ?? null,
        minimumMicroUsdt: ton?.minimumMicroUsdt.toString() ?? null, netMicroUsdt: quote?.netMicroUsdt.toString() ?? null };
    }));
  }
  @Post('admin/:id/quote') async quote(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string,
    @Body() body: Parameters<typeof recordTonPayoutQuote>[3]) {
    const actor = await verifiedOperator(headers);
    if (!payoutContract()) throw new NotFoundException();
    return recordTonPayoutQuote(db, id, actor, body);
  }
  @Post('admin/:id') async settle(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string,
    @Body() body: { status?: string; externalReference?: string; confirmedFailure?: boolean; proof?: TonProof }) {
    const actor = await verifiedOperator(headers);
    const contract = payoutContract();
    if (body?.status === 'PROCESSING' && !contract) throw new NotFoundException();
    if (!['PROCESSING','PAID','CANCELLED'].includes(body?.status ?? '')) throw new BadRequestException();
    if (body.status !== 'CANCELLED' && !(await db.$queryRaw<{ payoutId: string }[]>`SELECT "payoutId" FROM "CreatorPayoutTon" WHERE "payoutId" = ${id}`)[0]) throw new ConflictException('Legacy payout requires separate review');
    return transitionCreatorPayout(db, id, actor, body.status as 'PROCESSING' | 'PAID' | 'CANCELLED', body.externalReference, body.confirmedFailure === true, contract?.id, body.proof);
  }
}
