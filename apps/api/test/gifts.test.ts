import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { giftShares, giftSnapshot } from '../src/gift-ledger.js';
import { GiftsController } from '../src/gifts.js';
import { TelegramStarsController } from '../src/telegram-stars.js';
import { createSession, createVerifiedTelegramTestSession } from '../src/session.js';

test('gift snapshots use exact, versioned integer shares', () => {
  for (const [id, amount] of [['heart', 50], ['rose', 100], ['teddy', 500], ['diamond', 1000]] as const) {
    const snapshot = giftSnapshot(id);
    assert.equal(snapshot.amountStars, amount);
    assert.equal(snapshot.creatorStars + snapshot.platformStars, amount);
    assert.equal(snapshot.contractVersion, 'tips-v1');
  }
  assert.deepEqual(giftShares(75), { creatorStars: 60, platformStars: 15 });
  assert.deepEqual(giftShares(10000), { creatorStars: 8000, platformStars: 2000 });
  for (const value of [0, -5, 1, 6, 5.5, 10005, NaN, Infinity]) assert.throws(() => giftShares(value));
  assert.throws(() => giftSnapshot('rose', 5));
  assert.throws(() => giftSnapshot('missing'));
  assert.equal(giftSnapshot('custom', 5).amountStars, 5);
});

const db = new PrismaClient();
const gifts = new GiftsController();
const stars = new TelegramStarsController();
let headers: Record<string, string>, otherHeaders: Record<string, string>, creatorId: string, senderId: string;
let originalFetch: typeof fetch;
const secretHeaders = { 'x-telegram-webhook-secret': 'local-gifts-test-secret' };
const integration = process.env.GPOINT_GIFTS_INTEGRATION === 'true';
let orderId: string, payload: string, paymentId: string;

before(async () => {
  if (!integration) return;
  assert.equal(process.env.NODE_ENV, 'test');
  assert.match(process.env.DATABASE_URL ?? '', /@127\.0\.0\.1:55476\/gpoint_gifts_final_test$/);
  const stamp = BigInt(Date.now()) * 10n;
  const sender = await db.user.create({ data: { telegramUserId: stamp + 1n } });
  const recipient = await db.user.create({ data: { telegramUserId: stamp + 2n } });
  const other = await db.user.create({ data: { telegramUserId: stamp + 3n } });
  process.env.GPOINT_TELEGRAM_STARS_TEST_USER_IDS = [sender, recipient, other].map(u => u.telegramUserId.toString()).join(',');
  process.env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN = 'local-test-token';
  process.env.TELEGRAM_WEBHOOK_SECRET = secretHeaders['x-telegram-webhook-secret'];
  const creator = await db.creator.create({ data: { displayName: 'Test creator', slug: randomUUID(), profile: { create: { status: 'APPROVED' } }, owners: { create: { userId: recipient.id } } } });
  creatorId = creator.id; senderId = sender.id;
  await db.erosRelationshipMapping.create({ data: { userId: sender.id, creatorId, instanceId: randomUUID() } });
  headers = { authorization: `Bearer ${createVerifiedTelegramTestSession(sender.id)}` };
  otherHeaders = { authorization: `Bearer ${createVerifiedTelegramTestSession(other.id)}` };
  await assert.rejects(() => gifts.catalog({ authorization: `Bearer ${createSession(sender.id)}` }));
  originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/test/createInvoiceLink')) return Response.json({ ok: true, result: 'https://t.me/$test-invoice' });
    throw new Error('Unexpected external request in local integration test');
  };
});

after(async () => {
  if (originalFetch) globalThis.fetch = originalFetch;
  await db.$disconnect();
});

test('order validates recipient, amount, source and ownership; retries reuse the snapshot', { skip: !integration }, async () => {
  const body = { requestId: randomUUID(), recipientCreatorId: creatorId, giftId: 'rose', source: 'chat' };
  const catalog = await gifts.catalog(headers);
  assert.equal(catalog.items.length, 5);
  await assert.rejects(() => gifts.create(headers, { ...body, giftId: 'custom', customAmount: 7 }));
  await assert.rejects(() => gifts.create(otherHeaders, body));
  const [a, b] = await Promise.all([gifts.create(headers, body), gifts.create(headers, body)]);
  assert.equal(a.id, b.id); assert.equal(a.amountStars, 100);
  await assert.rejects(() => gifts.create(headers, { ...body, giftId: 'heart' }));
  await assert.rejects(() => gifts.status(otherHeaders, a.id));
  const order = await db.giftOrder.findUniqueOrThrow({ where: { id: a.id }, include: { payment: true } });
  assert.equal(order.creatorStars, 80); assert.equal(order.platformStars, 20);
  orderId = order.id; paymentId = order.paymentId; payload = order.payment.invoicePayload;
  await assert.rejects(() => db.giftOrder.update({ where: { id: orderId }, data: { amountStars: 200 } }));
});

test('checkout rejects forged proof and concurrent payment posts exactly once', { skip: !integration }, async () => {
  const order = await db.telegramStarsPayment.findUniqueOrThrow({ where: { id: paymentId } });
  const payer = order.payerTelegramUserId.toString();
  const query = { id: 'checkout-' + randomUUID(), telegramUserId: payer, currency: 'XTR', totalAmount: 100, invoicePayload: payload };
  assert.deepEqual(await stars.preCheckout(secretHeaders, { query: { ...query, totalAmount: 99 } }), { ok: false });
  assert.deepEqual(await stars.preCheckout(secretHeaders, { query: { ...query, currency: 'USD' } }), { ok: false });
  assert.deepEqual(await stars.preCheckout(secretHeaders, { query }), { ok: true });
  assert.deepEqual(await stars.preCheckout(secretHeaders, { query: { ...query, id: 'different' } }), { ok: false });
  const proof = { updateId: 1, telegramUserId: payer, payment: { invoicePayload: payload, currency: 'XTR', totalAmount: 100, telegramPaymentChargeId: 'charge-' + randomUUID() } };
  await assert.rejects(() => stars.successfulPayment({}, proof));
  await assert.rejects(() => stars.successfulPayment(secretHeaders, { ...proof, payment: { ...proof.payment, totalAmount: 99 } }));
  await Promise.all(Array.from({ length: 8 }, () => stars.successfulPayment(secretHeaders, proof)));
  const entries = await db.giftLedgerEntry.findMany({ where: { orderId } });
  assert.equal(entries.length, 2);
  assert.equal(entries.reduce((n, e) => n + e.amountStars, 0), 100);
  assert.deepEqual(entries.map(e => e.amountStars).sort((a,b) => a-b), [20, 80]);
  await assert.rejects(() => db.giftLedgerEntry.create({ data: { orderId, recipientKind: 'CREATOR', creatorId,
    operation: 'REVERSAL', amountStars: -1, currency: 'XTR', source: 'TIPS', contractVersion: 'tips-v1',
    environment: 'TEST', reversesId: entries.find(e => e.recipientKind === 'CREATOR')!.id } }));
  const ownerHeaders = { authorization: `Bearer ${createVerifiedTelegramTestSession((await db.creatorOwner.findFirstOrThrow({ where: { creatorId } })).userId)}` };
  const tips = await gifts.creatorTips(ownerHeaders);
  assert.equal(tips.thisMonthStars, 80);
  assert.equal(tips.giftsReceived, 1);
  assert.equal(tips.received[0].creatorStars, 80);
  assert.equal((await gifts.events(headers, creatorId)).items.length, 1);
  assert.equal((await gifts.events(otherHeaders, creatorId)).items.length, 0);
  await assert.rejects(() => db.giftLedgerEntry.update({ where: { id: entries[0].id }, data: { amountStars: 1 } }));
  await assert.rejects(() => db.giftLedgerEntry.delete({ where: { id: entries[0].id } }));
  assert.equal((await db.telegramStarsPayment.findUniqueOrThrow({ where: { id: paymentId } })).status, 'PAID');
});

test('confirmed refund is atomic, repeatable and retains original credits', { skip: !integration }, async () => {
  const payment = await db.telegramStarsPayment.findUniqueOrThrow({ where: { id: paymentId } });
  const transaction = { id: payment.telegramPaymentChargeId, date: Math.floor(Date.now()/1000), amount: 100,
    receiver: { type: 'user', transaction_type: 'invoice_payment', user: { id: Number(payment.payerTelegramUserId) } } };
  await Promise.all(Array.from({ length: 4 }, () => stars.reconcileTestTransaction(secretHeaders, { transaction })));
  const entries = await db.giftLedgerEntry.findMany({ where: { orderId } });
  assert.equal(entries.length, 4); assert.equal(entries.reduce((n,e) => n + e.amountStars, 0), 0);
  assert.equal(entries.filter(e => e.operation === 'REVERSAL').length, 2);
  const owner = await db.creatorOwner.findFirstOrThrow({ where: { creatorId } });
  const tips = await gifts.creatorTips({ authorization: `Bearer ${createVerifiedTelegramTestSession(owner.userId)}` });
  assert.equal(tips.thisMonthStars, 0);
  assert.equal(tips.giftsReceived, 0);
  assert.equal((await gifts.status(headers, orderId)).status, 'REFUNDED');
  assert.equal((await gifts.events(headers, creatorId)).items[0].status, 'refunded');
  assert.equal((await db.giftOrder.findUniqueOrThrow({ where: { id: orderId } })).senderId, senderId);
});

test('a ledger failure rolls back payment and reconciliation can recover the confirmation', { skip: !integration }, async () => {
  const body = { requestId: randomUUID(), recipientCreatorId: creatorId, giftId: 'custom', customAmount: 75, source: 'profile' };
  const created = await gifts.create(headers, body);
  const payment = await db.telegramStarsPayment.findUniqueOrThrow({ where: { id: created.paymentId } });
  const proof = { updateId: 2, telegramUserId: payment.payerTelegramUserId.toString(), payment: {
    invoicePayload: payment.invoicePayload, currency: 'XTR', totalAmount: 75, telegramPaymentChargeId: 'charge-' + randomUUID() } };
  assert.deepEqual(await stars.preCheckout(secretHeaders, { query: {
    id: 'checkout-' + randomUUID(), telegramUserId: payment.payerTelegramUserId.toString(),
    invoicePayload: payment.invoicePayload, currency: 'XTR', totalAmount: 75,
  } }), { ok: true });
  await db.$executeRawUnsafe(`CREATE FUNCTION "gift_test_fail"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test failure'; END; $$`);
  await db.$executeRawUnsafe(`CREATE TRIGGER "gift_test_fail" BEFORE INSERT ON "GiftLedgerEntry" FOR EACH ROW EXECUTE FUNCTION "gift_test_fail"()`);
  try {
    await assert.rejects(() => stars.successfulPayment(secretHeaders, proof));
    assert.equal((await db.telegramStarsPayment.findUniqueOrThrow({ where: { id: payment.id } })).status, 'CHECKOUT_PENDING');
    assert.equal(await db.giftLedgerEntry.count({ where: { orderId: created.id } }), 0);
  } finally {
    await db.$executeRawUnsafe(`DROP TRIGGER "gift_test_fail" ON "GiftLedgerEntry"`);
    await db.$executeRawUnsafe(`DROP FUNCTION "gift_test_fail"()`);
  }
  const transaction = { id: proof.payment.telegramPaymentChargeId, date: Math.floor(Date.now()/1000), amount: 75,
    source: { type: 'user', transaction_type: 'invoice_payment', invoice_payload: payment.invoicePayload, user: { id: Number(payment.payerTelegramUserId) } } };
  await stars.reconcileTestTransaction(secretHeaders, { transaction });
  assert.equal(await db.giftLedgerEntry.count({ where: { orderId: created.id } }), 2);
  assert.equal((await gifts.events(headers, creatorId)).items.some(e => e.id === created.id), true);
  assert.equal((await gifts.events(otherHeaders, creatorId)).items.some(e => e.id === created.id), false);
  const tips = await gifts.creatorTips(otherHeaders).catch(() => null);
  assert.equal(tips, null);
});

test('refund timeout reconciles Telegram proof without sending a second refund', { skip: !integration }, async () => {
  const created = await gifts.create(headers, { requestId: randomUUID(), recipientCreatorId: creatorId, giftId: 'heart', source: 'profile' });
  const payment = await db.telegramStarsPayment.findUniqueOrThrow({ where: { id: created.paymentId } });
  const charge = 'charge-' + randomUUID();
  await stars.successfulPayment(secretHeaders, { updateId: 3, telegramUserId: payment.payerTelegramUserId.toString(), payment: {
    invoicePayload: payment.invoicePayload, currency: 'XTR', totalAmount: 50, telegramPaymentChargeId: charge } });
  const previousFetch = globalThis.fetch;
  let refunds = 0;
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes('/test/refundStarPayment')) { refunds++; throw new Error('simulated lost response'); }
    if (url.includes('/test/getStarTransactions')) return Response.json({ ok: true, result: { transactions: refunds ? [{
      id: charge, date: Math.floor(Date.now()/1000), amount: 50,
      receiver: { type: 'user', transaction_type: 'invoice_payment', user: { id: Number(payment.payerTelegramUserId) } },
    }] : [] } });
    throw new Error('Unexpected external request in local integration test');
  };
  try {
    assert.equal((await gifts.refund(headers, created.id)).status, 'REFUNDED');
    assert.equal((await gifts.refund(headers, created.id)).status, 'REFUNDED');
    assert.equal(refunds, 1);
    const entries = await db.giftLedgerEntry.findMany({ where: { orderId: created.id } });
    assert.equal(entries.length, 4);
    assert.equal(entries.reduce((sum, e) => sum + e.amountStars, 0), 0);
  } finally { globalThis.fetch = previousFetch; }
});

test('profile gift produces one durable reaction without changing ledger or exposing other users', { skip: !integration }, async () => {
  const { loadGiftTrait, processGiftReaction } = await import('../src/gift-awareness.js');
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'local-test-only';
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === 'https://openrouter.ai/api/v1/chat/completions') {
      calls++;
      assert.match(String(init?.body), /Heart/);
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'That heart made me smile!' } }] });
    }
    return previousFetch(input, init);
  };
  try {
    const created = await gifts.create(headers, { requestId: randomUUID(), recipientCreatorId: creatorId, giftId: 'heart', source: 'profile' });
    const payment = await db.telegramStarsPayment.findUniqueOrThrow({ where: { id: created.paymentId } });
    const proof = { updateId: 4, telegramUserId: payment.payerTelegramUserId.toString(), payment: {
      invoicePayload: payment.invoicePayload, currency: 'XTR', totalAmount: 50, telegramPaymentChargeId: 'charge-' + randomUUID() } };
    await stars.successfulPayment(secretHeaders, proof);
    await stars.successfulPayment(secretHeaders, proof);
    await Promise.all(Array.from({ length: 4 }, () => processGiftReaction(db, created.id)));
    let order = await db.giftOrder.findUniqueOrThrow({ where: { id: created.id } });
    for (let i = 0; i < 100 && order.reactionStatus === 'GENERATING'; i++) {
      await new Promise(resolve => setTimeout(resolve, 20));
      order = await db.giftOrder.findUniqueOrThrow({ where: { id: created.id } });
    }
    assert.equal(calls, 1);
    assert.equal(order.reactionStatus, 'READY');
    assert.equal(order.reactionText, 'That heart made me smile!');
    assert.equal(await db.giftLedgerEntry.count({ where: { orderId: created.id } }), 2);
    assert.ok((await gifts.events(headers, creatorId)).items.some(e => e.id === created.id && e.reaction?.text === order.reactionText));
    assert.ok(!(await gifts.events(otherHeaders, creatorId)).items.some(e => e.id === created.id));
    assert.match((await loadGiftTrait(db, senderId, creatorId, 'TEST'))?.text ?? '', /Heart/);
    assert.equal(await loadGiftTrait(db, senderId, creatorId, 'PRODUCTION'), undefined);
    await assert.rejects(() => db.giftOrder.update({ where: { id: created.id }, data: { amountStars: 100 } }));
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousKey;
  }
});
