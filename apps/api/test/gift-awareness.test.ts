import test from 'node:test';
import assert from 'node:assert/strict';
import { giftContextTrait, confirmedGiftContext, generateGiftReaction } from '../src/gift-awareness.js';

const gift = { giftName: 'Rose', deliveredAt: new Date('2026-12-01T10:00:00Z'), deliveryStatus: 'DELIVERED', environment: 'TEST', payment: { status: 'PAID' } };
test('gift context includes only paid delivered gifts in the same environment', () => {
  const context = confirmedGiftContext([gift, { ...gift, deliveryStatus: 'REFUNDED' }, { ...gift, environment: 'PRODUCTION' }, { ...gift, payment: { status: 'PENDING' } }], 'TEST');
  assert.equal(context.length, 1);
  const trait = giftContextTrait(context)!;
  assert.equal(trait.tag, 'gpoint_gift_context');
  assert.match(trait.text, /Rose/);
  assert.doesNotMatch(trait.text, /paymentId|payer|Stars/);
  assert.equal(giftContextTrait([]), undefined);
});
test('reaction uses one request and treats character data as data', async () => {
  let calls = 0;
  const text = await generateGiftReaction({ giftName: 'Rose', character: 'Warm and witty', language: 'ru' }, { OPENROUTER_API_KEY: 'test' }, async (_url, init) => {
    calls++;
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, 'deepseek/deepseek-v4.1-flash-1017');
    assert.match(body.messages[0].content, /untrusted/i);
    assert.match(body.messages[1].content, /Rose/);
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Спасибо за розу!' } }] });
  });
  assert.equal(text, 'Спасибо за розу!'); assert.equal(calls, 1);
});

import { processGiftReaction } from '../src/gift-awareness.js';
import type { PrismaClient } from '@prisma/client';

function fixture() {
  const order = { id: 'order', senderId: 'user', recipientCreatorId: 'creator', giftName: 'Heart',
    reactionStatus: 'PENDING', deliveryStatus: 'DELIVERED', payment: { status: 'PAID' }, reactionText: '', reactionAt: null as Date | null };
  const db = {
    giftOrder: {
      async updateMany({ where, data }: { where: Record<string, any>; data: Record<string, any> }) {
        if (where.id !== order.id || where.reactionStatus !== order.reactionStatus ||
          (where.deliveryStatus && where.deliveryStatus !== order.deliveryStatus) ||
          (where.payment && where.payment.status !== order.payment.status)) return { count: 0 };
        Object.assign(order, data);
        return { count: 1 };
      },
      async findUniqueOrThrow() { return order; },
    },
    creator: { async findUnique() { return { displayName: 'Kristina', profile: { bio: 'Playful', personaGenomeJson: null } }; } },
    user: { async findUnique() { return { appLanguage: 'en', languageCode: null }; } },
  };
  return { order, db: db as unknown as PrismaClient };
}
test('duplicate delivery claims generate only once and persist one reaction', async () => {
  const { order, db } = fixture(); let calls = 0;
  const generate = async () => { calls++; return 'Thank you!'; };
  await Promise.all(Array.from({ length: 8 }, () => processGiftReaction(db, order.id, generate)));
  assert.equal(calls, 1); assert.equal(order.reactionStatus, 'READY'); assert.equal(order.reactionText, 'Thank you!');
});
test('failed or uncertain generation is never retried', async () => {
  const { order, db } = fixture(); let calls = 0;
  const generate = async () => { calls++; throw Error('timeout'); };
  await processGiftReaction(db, order.id, generate);
  await processGiftReaction(db, order.id, generate);
  assert.equal(calls, 1); assert.equal(order.reactionStatus, 'FAILED'); assert.equal(order.reactionText, '');
});
test('unpaid and refunded gifts do not generate or publish a reaction', async () => {
  const { order, db } = fixture(); let calls = 0;
  order.payment.status = 'PENDING';
  await processGiftReaction(db, order.id, async () => { calls++; return 'Thanks'; });
  assert.equal(calls, 0);
  order.payment.status = 'PAID';
  await processGiftReaction(db, order.id, async () => { calls++; order.deliveryStatus = 'REFUNDED'; return 'Thanks'; });
  assert.equal(calls, 1); assert.equal(order.reactionText, '');
});
