import test from 'node:test';
import assert from 'node:assert/strict';
import { finishChannelLeave, requestChannelDisconnect } from '../src/telegram-channel-disconnect.js';

function fixture() {
  const row: any = { id: 'channel', creatorId: 'creator', telegramChatId: '-1001', status: 'CONNECTED', leaveChatRequestedAt: null, leaveChatConfirmedAt: null, leaveChatLeaseUntil: null };
  const delegate = {
    async findUnique() { return { ...row }; },
    async update({ data }: any) { Object.assign(row, data); return { ...row }; },
    async updateMany({ where, data }: any) {
      if (where.status !== row.status || where.leaveChatRequestedAt?.getTime() !== row.leaveChatRequestedAt?.getTime() || row.leaveChatConfirmedAt) return { count: 0 };
      if (where.OR && row.leaveChatLeaseUntil && row.leaveChatLeaseUntil > where.OR[1].leaveChatLeaseUntil.lte) return { count: 0 };
      Object.assign(row, data); return { count: 1 };
    },
  };
  const db: any = { telegramChannel: delegate, $queryRaw: async () => [], $transaction: async (fn: any) => fn(db) };
  return { row, db };
}

test('disconnect stops ingestion before leave and confirms only once', async () => {
  const { row, db } = fixture(); const calls: string[] = [];
  const api: any = async (method: string) => { calls.push(method); assert.equal(row.status, 'DISCONNECTED'); return true; };
  await requestChannelDisconnect('creator', api, db);
  assert.ok(row.leaveChatConfirmedAt); await requestChannelDisconnect('creator', api, db);
  assert.deepEqual(calls, ['leaveChat']);
});

test('failed leave remains pending, retries safely, and reconciles ambiguous success', async () => {
  const { row, db } = fixture();
  const failed: any = async () => { throw new Error('network'); };
  await requestChannelDisconnect('creator', failed, db);
  assert.equal(row.status, 'DISCONNECTED'); assert.equal(row.leaveChatConfirmedAt, null);
  let calls = 0;
  await finishChannelLeave('channel', (async () => { calls++; return true; }) as any, db);
  assert.equal(calls, 0);
  const recovered: any = async (method: string) => {
    if (method === 'leaveChat') throw new Error('timeout');
    return method === 'getMe' ? { id: 1 } : { status: 'left' };
  };
  await finishChannelLeave('channel', recovered, db, new Date(row.leaveChatLeaseUntil.getTime() + 1));
  assert.ok(row.leaveChatConfirmedAt);
});

test('unknown Telegram membership never confirms a failed leave', async () => {
  const { row, db } = fixture();
  const api: any = async (method: string) => { if (method === 'leaveChat') throw Error('timeout'); return method === 'getMe' ? { id: 1 } : { status: 'administrator' }; };
  await requestChannelDisconnect('creator', api, db);
  assert.equal(row.leaveChatConfirmedAt, null);
});
