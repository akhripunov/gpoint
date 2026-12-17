import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { randomInt, randomUUID, createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { refundPremiumPeriod } from '../src/premium-subscription.js';
import { stageRevenueExchange, completeRevenueExchange, recordRevenueReceipt, closeRevenuePeriod, creatorRevenueSummary } from '../src/creator-revenue.js';
const url = new URL(process.env.DATABASE_URL ?? 'invalid:');
const ci = process.env.CI === 'true' && process.env.NODE_ENV === 'test' && url.hostname === '127.0.0.1' && url.pathname === '/gpoint' && url.username === 'gpoint' && url.password === 'gpoint_dev_only';
if (!ci && (process.env.NODE_ENV !== 'test' || !['localhost','127.0.0.1'].includes(url.hostname) || !url.pathname.endsWith('_test'))) throw Error('Disposable test DB required');
const admin = ci ? new PrismaClient({ datasourceUrl: url.toString() }) : null;
const name = 'gpoint_revenue_' + randomUUID().replaceAll('-','') + '_test';
if (ci) { const isolated = new URL(url); isolated.pathname = '/' + name; process.env.DATABASE_URL = isolated.toString(); }
const db = new PrismaClient(); let created = false;
process.env.GPOINT_TELEGRAM_STARS_TEST_MODE = 'true';
process.env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN = 'revenue-isolated-test';
process.env.GPOINT_CREATOR_REVENUE_ACCOUNTING = 'true';
process.env.GPOINT_CREATOR_REVENUE_START_AT = '2026-01-01T00:00:00.000Z';
before(async () => { if (admin) { await admin.$executeRawUnsafe('CREATE DATABASE "'+name+'"'); created=true;
  execFileSync('pnpm',['--filter','@gpoint/db','exec','prisma','migrate','deploy'],{env:process.env,stdio:'pipe'}); } });
after(async () => { await db.$disconnect(); if (admin) { try { if (created) await admin.$executeRawUnsafe('DROP DATABASE "'+name+'" WITH (FORCE)'); } finally { await admin.$disconnect(); } } });
test('paid period activity, concurrent close and immutable refund conserve revenue', async () => {
  const id = randomInt(1000000000,2000000000), now = new Date(), start = new Date(now.getTime()-100000), end = new Date(now.getTime()+100000);
  const user = await db.user.create({data:{telegramUserId:BigInt(id)}});
  const payment = await db.telegramStarsPayment.create({data:{invoicePayload:'test_'+id,userId:user.id,payerTelegramUserId:BigInt(id),expectedAmountStars:240,status:'PAID'}});
  const sub = await db.premiumSubscription.create({data:{userId:user.id,invoicePayload:'premium_'+id,planVersion:'premium-monthly-v1',priceStars:240,authorizationEnvironment:'test',authorizationBotFingerprint:createHash('sha256').update('revenue-isolated-test').digest('hex')}});
  const period = await db.premiumSubscriptionPeriod.create({data:{subscriptionId:sub.id,paymentId:payment.id,chargeId:'charge_'+id,startsAt:start,endsAt:end}});
  await recordRevenueReceipt(db,period.id,240,0,0n);
  await recordRevenueReceipt(db,period.id,240,0,0n);
  const creatorA = 'A_' + id;
  for (const [name,count] of [['A',6],['B',3],['C',1]] as const) for (let i=0;i<count;i++) {
    const creator = name + '_' + id, msg = randomUUID(); assert.equal(await stageRevenueExchange(db,user.id,creator,'session',msg,now),true);
    await completeRevenueExchange(db,user.id,creator,'session',msg,'response_'+msg,now);
    await completeRevenueExchange(db,user.id,creator,'session',msg,'response_'+msg,now);
  }
  assert.equal(await db.creatorRevenueActivity.count({where:{periodId:period.id}}),10);
  assert.equal((await creatorRevenueSummary(db,creatorA,now)).estimatedNanoStars,'28800000000');
  await assert.rejects(closeRevenuePeriod(db,period.id,now));
  const results = await Promise.all([closeRevenuePeriod(db,period.id,end),closeRevenuePeriod(db,period.id,end)]);
  assert.deepEqual(results.sort(),['CLOSED','DUPLICATE']);
  const rows = await db.premiumFinancialEvent.findMany({where:{periodId:period.id,kind:{in:['CREATOR_CREDIT','PLATFORM_CREDIT']}}});
  assert.equal(rows.reduce((n,r)=>n+(r.amountNano??0n),0n),240000000000n);
  assert.equal((await creatorRevenueSummary(db,creatorA,end)).confirmedNanoStars,'28800000000');
  assert.equal((await refundPremiumPeriod(db, 'charge_'+id, end)).status, 'REFUNDED');
  assert.equal((await refundPremiumPeriod(db, 'charge_'+id, end)).status, 'DUPLICATE');
  assert.equal((await creatorRevenueSummary(db,creatorA,end)).balanceNanoStars,'0');
  await assert.rejects(db.premiumFinancialEvent.updateMany({where:{periodId:period.id},data:{amountStars:1}}));
});

test('no activity stays unallocated and refund reverses it', async () => {
  const id = randomInt(1000000000,2000000000), now = new Date(), start = new Date(now.getTime()-2000), end = new Date(now.getTime()-1000);
  const user = await db.user.create({data:{telegramUserId:BigInt(id)}});
  const pay = await db.telegramStarsPayment.create({data:{invoicePayload:'empty_'+id,userId:user.id,payerTelegramUserId:BigInt(id),expectedAmountStars:240,status:'PAID'}});
  const sub = await db.premiumSubscription.create({data:{userId:user.id,invoicePayload:'premium_empty_'+id,planVersion:'premium-monthly-v1',priceStars:240,authorizationEnvironment:'test',authorizationBotFingerprint:createHash('sha256').update('revenue-isolated-test').digest('hex')}});
  const period = await db.premiumSubscriptionPeriod.create({data:{subscriptionId:sub.id,paymentId:pay.id,chargeId:'empty_'+id,startsAt:start,endsAt:end}});
  await recordRevenueReceipt(db,period.id,240,0,0n);
  assert.equal(await closeRevenuePeriod(db,period.id,now),'CLOSED');
  const unallocated = await db.premiumFinancialEvent.findUniqueOrThrow({where:{sourceKey:period.id+':unallocated'}});
  assert.equal(unallocated.amountNano,48000000000n);
  await refundPremiumPeriod(db,'empty_'+id,now);
  const reversed = await db.premiumFinancialEvent.findUniqueOrThrow({where:{sourceKey:period.id+':unallocated:reverse'}});
  assert.equal(reversed.amountNano,-48000000000n);
});

test('refund before closing blocks credits, including late receipts', async () => {
  const id = randomInt(1000000000,2000000000), now = new Date(), start = new Date(now.getTime()-2000), end = new Date(now.getTime()-1000);
  const user = await db.user.create({data:{telegramUserId:BigInt(id)}});
  const pay = await db.telegramStarsPayment.create({data:{invoicePayload:'before_'+id,userId:user.id,payerTelegramUserId:BigInt(id),expectedAmountStars:240,status:'PAID'}});
  const sub = await db.premiumSubscription.create({data:{userId:user.id,invoicePayload:'premium_before_'+id,planVersion:'premium-monthly-v1',priceStars:240,authorizationEnvironment:'test',authorizationBotFingerprint:createHash('sha256').update('revenue-isolated-test').digest('hex')}});
  const period = await db.premiumSubscriptionPeriod.create({data:{subscriptionId:sub.id,paymentId:pay.id,chargeId:'before_'+id,startsAt:start,endsAt:end}});
  await refundPremiumPeriod(db,'before_'+id,now);
  await recordRevenueReceipt(db,period.id,240,0,0n);
  await assert.rejects(closeRevenuePeriod(db,period.id,now));
  assert.equal(await db.premiumFinancialEvent.count({where:{periodId:period.id,kind:'CREATOR_CREDIT'}}),0);
  assert.equal((await db.premiumFinancialEvent.findUniqueOrThrow({where:{sourceKey:period.id+':receipt:reverse'}})).amountNano,-240000000000n);
});
