import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { creatorPayoutBalance, recordTonPayoutQuote, reserveCreatorPayout, transitionCreatorPayout } from '../src/creator-payouts.js';
import { giftSnapshot, postGiftLedger } from '../src/gift-ledger.js';
import { normalizeTonAddress, TON_USDT_MASTER } from '../src/ton-payout-policy.js';

const url = new URL(process.env.DATABASE_URL ?? 'invalid:');
const ci = process.env.CI === 'true' && process.env.NODE_ENV === 'test' && url.hostname === '127.0.0.1' &&
  url.pathname === '/gpoint' && url.username === 'gpoint' && url.password === 'gpoint_dev_only';
if (!ci && (process.env.NODE_ENV !== 'test' || url.hostname !== '127.0.0.1' || !url.pathname.endsWith('_test')))
  throw Error('Disposable local test database required');
const admin = ci ? new PrismaClient({ datasourceUrl: url.toString() }) : null;
const name = 'gpoint_ton_' + randomUUID().replaceAll('-', '') + '_test';
if (ci) { const isolated = new URL(url); isolated.pathname = '/' + name; process.env.DATABASE_URL = isolated.toString(); }
const db = new PrismaClient(); let created = false;
before(async () => {
  if (!admin) return;
  await admin.$executeRawUnsafe('CREATE DATABASE "' + name + '"'); created = true;
  execFileSync('pnpm', ['--filter','@gpoint/db','exec','prisma','migrate','deploy'], { env: process.env, stdio: 'pipe' });
});
after(async () => {
  await db.$disconnect();
  if (admin) { try { if (created) await admin.$executeRawUnsafe('DROP DATABASE "' + name + '" WITH (FORCE)'); }
    finally { await admin.$disconnect(); } }
});
test('manual TON payout requires released funds, actual exchange and matching unique proof', async () => {
  const payer = await db.user.create({ data: { telegramUserId: BigInt(Date.now()) } });
  const creator = await db.creator.create({ data: { displayName: 'Synthetic', slug: randomUUID(),
    profile: { create: { status: 'APPROVED' } }, owners: { create: { userId: payer.id } } } });
  const payment = await db.telegramStarsPayment.create({ data: { invoicePayload: 'gift_' + randomUUID(), userId: payer.id,
    payerTelegramUserId: payer.telegramUserId, expectedAmountStars: 100, currency: 'XTR', status: 'PAID' } });
  const order = await db.giftOrder.create({ data: { ...giftSnapshot('rose'), requestId: randomUUID(), paymentId: payment.id,
    senderId: payer.id, recipientCreatorId: creator.id, payerTelegramUserId: payer.telegramUserId, source: 'profile',
    environment: 'PRODUCTION', botIdentity: 'synthetic' } });
  await db.$transaction(tx => postGiftLedger(tx, payment.id));
  await db.$executeRaw`INSERT INTO "GiftReceipt" ("orderId", "chargeId", "amountStars", "createdAt")
    VALUES (${order.id}, ${randomUUID()}, 100, ${new Date().toISOString()}::text::timestamp)`;
  const destination = normalizeTonAddress('0:' + '1'.repeat(64), 'mainnet')!;
  const contract = { id: 'ton-usdt-v1', minimum: 1n };
  const ton = { destinationRaw: destination, minimumMicroUsdt: 20_000_000n, conversionPayer: 'GPOINT' as const, transferPayer: 'GPOINT' as const };
  const amount = 40_000_000_000n;
  const payout = await reserveCreatorPayout(db, creator.id, payer.id, 'request-one', amount, contract, ton);
  assert.equal((await reserveCreatorPayout(db, creator.id, payer.id, 'request-one', amount, contract, ton)).id, payout.id);
  await assert.rejects(() => reserveCreatorPayout(db, creator.id, payer.id, 'request-one', amount, contract, { ...ton, destinationRaw: '0:' + '2'.repeat(64) }));
  await assert.rejects(() => transitionCreatorPayout(db, payout.id, 'owner', 'PROCESSING', undefined, false, contract.id));
  const quote = { releasedNanoStars: amount.toString(), exchangedNanoTon: '10000000000', exchangedAt: new Date().toISOString(),
    grossMicroUsdt: '20000000', conversionFeeMicroUsdt: '50000', transferFeeMicroUsdt: '10000', transferFeeNanoTon: '2000000',
    conversionFeeCurrency: 'USDT', conversionFeeNativeUnits: '50000',
    fragmentReference: 'fragment-ref-' + randomUUID(), exchangeReference: 'exchange-ref-' + randomUUID(),
    telegramFundsAvailable: true, actualExchangeConfirmed: true };
  await assert.rejects(() => recordTonPayoutQuote(db, payout.id, 'owner', { ...quote, telegramFundsAvailable: false }));
  await assert.rejects(() => recordTonPayoutQuote(db, payout.id, 'owner', { ...quote, grossMicroUsdt: '19999999' }));
  assert.equal((await recordTonPayoutQuote(db, payout.id, 'owner', quote)).netMicroUsdt, '20000000');
  await assert.rejects(() => recordTonPayoutQuote(db, payout.id, 'owner', quote));
  await transitionCreatorPayout(db, payout.id, 'owner', 'PROCESSING', undefined, false, contract.id);
  const hash = 'a'.repeat(64);
  const proof = { transactionHash: hash, destination, amountMicroUsdt: '20000000', master: TON_USDT_MASTER, independentlyVerified: true,
    transferFeeNanoTon: '2100000', transferFeeMicroUsdt: '10500' };
  await assert.rejects(() => transitionCreatorPayout(db, payout.id, 'owner', 'PAID', hash));
  await assert.rejects(() => transitionCreatorPayout(db, payout.id, 'owner', 'PAID', hash, false, undefined, { ...proof, amountMicroUsdt: '19999999' }));
  await transitionCreatorPayout(db, payout.id, 'owner', 'PAID', hash, false, undefined, proof);
  await transitionCreatorPayout(db, payout.id, 'owner', 'PAID', hash, false, undefined, proof);
  assert.equal((await creatorPayoutBalance(db, creator.id)).availableNanoStars, '40000000000');
  const expenses = await db.$queryRaw<{ kind: string; currency: string; amount: bigint; equivalentMicroUsdt: bigint }[]>`
    SELECT kind, currency, amount, "equivalentMicroUsdt" FROM "CreatorPayoutTonExpense" WHERE "payoutId" = ${payout.id} ORDER BY kind`;
  assert.deepEqual(expenses, [
    { kind: 'CONVERSION', currency: 'USDT', amount: 50000n, equivalentMicroUsdt: 50000n },
    { kind: 'TRANSFER', currency: 'TON', amount: 2100000n, equivalentMicroUsdt: 10500n }
  ]);
  await assert.rejects(db.$executeRaw`DELETE FROM "CreatorPayoutTonExpense" WHERE "payoutId" = ${payout.id}`);
  await assert.rejects(db.$executeRaw`UPDATE "CreatorPayoutTonQuote" SET "netMicroUsdt" = 1 WHERE "payoutId" = ${payout.id}`);
  const second = await reserveCreatorPayout(db, creator.id, payer.id, 'request-two', amount, contract, ton);
  await assert.rejects(() => recordTonPayoutQuote(db, second.id, 'owner', { ...quote }));
  await recordTonPayoutQuote(db, second.id, 'owner', { ...quote, fragmentReference: 'fragment-ref-' + randomUUID(), exchangeReference: 'exchange-ref-' + randomUUID() });
  await transitionCreatorPayout(db, second.id, 'owner', 'PROCESSING', undefined, false, contract.id);
  await assert.rejects(() => transitionCreatorPayout(db, second.id, 'owner', 'PAID', hash, false, undefined, proof));
  await assert.rejects(() => transitionCreatorPayout(db, second.id, 'owner', 'CANCELLED'));
});
