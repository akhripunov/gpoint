import test from 'node:test';
import assert from 'node:assert/strict';
import { channelHasImportConsent, recordConnectionConsent, CONSENT_GRANTED, SMART_IMPORT_CONSENT_VERSION } from '../src/smart-import-consent.js';
const channel = { id: 'channel', creatorId: 'creator', telegramChatId: '-1', connectedAt: new Date('2026-01-01'), status: 'CONNECTED' };
test('consent requires a real request and is bound to the exact connection', async () => {
  const records: any[] = [];
  let request: any = null;
  const tx = { creatorOwner: { findMany: async () => [{ userId: 'user' }] }, productEvent: { findFirst: async () => request, create: async ({ data }: any) => records.push(data), findMany: async () => records } };
  assert.equal(await recordConnectionConsent(tx, 'user', 'challenge', channel), false);
  assert.equal(await channelHasImportConsent(tx, channel), false);
  request = { metadataJson: { version: SMART_IMPORT_CONSENT_VERSION }, createdAt: new Date('2026-01-01') };
  assert.equal(await recordConnectionConsent(tx, 'user', 'challenge', channel), true);
  assert.equal(records[0].eventType, CONSENT_GRANTED);
  assert.equal(await channelHasImportConsent(tx, channel), true);
  records[0].userId = 'former-owner';
  assert.equal(await channelHasImportConsent(tx, channel), false);
  records[0].userId = 'user';
  for (const change of [{ status: 'DISCONNECTED' }, { telegramChatId: '-2' }, { connectedAt: new Date('2026-02-01') }])
    assert.equal(await channelHasImportConsent(tx, { ...channel, ...change }), false);
});
