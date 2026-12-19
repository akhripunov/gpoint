import test from 'node:test';
import assert from 'node:assert/strict';
import { resumeReconnectedImport } from '../src/smart-import-bull.js';

function fixture() {
  const connectedAt = new Date('2026-02-01');
  const channel = { id: 'channel', creatorId: 'creator', telegramChatId: '-1', status: 'CONNECTED', connectedAt };
  const job: any = { id: 'job', channelId: 'channel', chatId: '-1', messageId: 18, state: 'REVIEW', reason: 'channel-consent-required',
    createdAt: new Date('2026-01-03'), payload: { message_id: 18, chat: { id: '-1' } },
    result: { connectedAt: '2026-01-01T00:00:00.000Z' }, usage: null };
  let updated: any;
  const tx: any = { $queryRaw: async () => {}, telegramChannel: { findUnique: async () => channel },
    creatorOwner: { findMany: async () => [{ userId: 'owner' }] },
    productEvent: { findFirst: async () => null, findMany: async () => [{ userId: 'owner', metadataJson: { version: 'channel-rights-v4',
      chatId: '-1', connectedAt: connectedAt.toISOString(), acceptedAt: connectedAt.toISOString(),
      scope: 'public-text-images-video', rightsConfirmed: true, aiProcessing: true } }] },
    gpointAgeAssurance: { findMany: async () => [{ sourceTenantId: 'gpoint-app-entry-age-v1', ageBand: 'adult',
      status: 'self_attested', method: 'self_attested', assertedAt: new Date('2025-01-01') }] },
    smartImportJob: { findUnique: async () => job, findFirst: async () => null,
      updateMany: async (args: any) => { updated = args.data; return { count: 1 }; } } };
  return { db: { $transaction: async (fn: any) => fn(tx) }, channel, job, updated: () => updated, tx };
}
test('reconnected channel resumes only an unprocessed consent hold', async () => {
  const f = fixture();
  assert.equal(await resumeReconnectedImport(f.db, f.job), true);
  assert.equal(f.updated().state, 'QUEUED');
  assert.equal(f.updated().result.connectedAt, f.channel.connectedAt.toISOString());
});
test('reconnection does not replay other channels, paid requests or newer edits', async () => {
  for (const change of ['channel','paid','settled','journal','invalid-date','edit','reason','missing','no-authorized-ai'] as const) {
    const f = fixture();
    if (change === 'channel') f.channel.telegramChatId = '-2';
    if (change === 'paid') f.job.usage = { attempted: true };
    if (change === 'settled') f.job.usage = { ledger: true, attempted: false };
    if (change === 'journal') f.tx.productEvent.findFirst = async () => ({ id: 'existing-cost' });
    if (change === 'invalid-date') f.job.result.connectedAt = 'invalid';
    if (change === 'no-authorized-ai') f.tx.productEvent.findMany = async () => [];
    if (change === 'edit') f.tx.smartImportJob.findFirst = async () => ({ id: 'newer' });
    if (change === 'reason') f.job.reason = 'private-data-screen';
    if (change === 'missing') f.job.payload = {};
    assert.equal(await resumeReconnectedImport(f.db, f.job), false, change);
    assert.equal(f.updated(), undefined);
  }
});
