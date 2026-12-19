import test from 'node:test';
import assert from 'node:assert/strict';
import { channelHasImportConsent, recordConnectionConsent, CONSENT_GRANTED, SMART_IMPORT_CONSENT_VERSION, CHANNEL_RIGHTS_VERSION } from '../src/smart-import-consent.js';
const channel = { id: 'channel', creatorId: 'creator', telegramChatId: '-1', connectedAt: new Date('2026-01-01'), status: 'CONNECTED' };
function store(version = CHANNEL_RIGHTS_VERSION) {
  const grants: any[] = [];
  const tx = { creatorOwner: { findMany: async () => [{ userId: 'owner' }] }, productEvent: {
    findFirst: async () => version ? { metadataJson: { version }, createdAt: channel.connectedAt } : null,
    findMany: async () => grants,
    create: async ({ data }: any) => { grants.push(data); return data; },
  } };
  return { tx, grants };
}
test('only explicit channel grants authorize import, with no fabricated participant attestations', async () => {
  const { tx, grants } = store();
  assert.equal(await channelHasImportConsent(tx, channel), false);
  assert.equal(await recordConnectionConsent(tx, 'owner', 'challenge', channel), true);
  assert.equal(grants[0].eventType, CONSENT_GRANTED);
  assert.equal(grants[0].metadataJson.rightsConfirmed, true);
  assert.equal(grants[0].metadataJson.adultParticipantsAttested, undefined);
  assert.equal(grants[0].metadataJson.aiProcessing, true);
  assert.equal(await channelHasImportConsent(tx, channel, true), true);
  assert.equal(await channelHasImportConsent(tx, channel, true, true), false);
  grants[0].metadataJson.aiProcessing = false;
  assert.equal(await channelHasImportConsent(tx, channel, true), false);
  grants[0].metadataJson.aiProcessing = true;
  for (const change of [{ status: 'DISCONNECTED' }, { connectedAt: null }, { telegramChatId: '-2' }, { connectedAt: new Date('2026-02-01') }])
    assert.equal(await channelHasImportConsent(tx, { ...channel, ...change }), false);
  grants[0].userId = 'other';
  assert.equal(await channelHasImportConsent(tx, channel), false);
});
test('historical explicit participant grants retain their actual scope', async () => {
  const { tx } = store(SMART_IMPORT_CONSENT_VERSION);
  await recordConnectionConsent(tx, 'owner', 'challenge', channel);
  assert.equal(await channelHasImportConsent(tx, channel, true, true), true);
  const missing = store('');
  assert.equal(await recordConnectionConsent(missing.tx, 'owner', 'challenge', channel), false);
  assert.equal(await channelHasImportConsent(missing.tx, channel), false);
});
test('recovery requires a rights request bound to the exact successful connection', async () => {
  const { recoverConnectionConsent } = await import('../src/smart-import-consent.js');
  const { tx, grants } = store();
  const extended: any = tx;
  let filter: any;
  extended.telegramConnectionChallenge = { findMany: async ({ where }: any) => { filter = where; return [{ id: 'challenge', userId: 'owner' }]; } };
  assert.equal(await recoverConnectionConsent(extended, channel), true);
  assert.equal(filter.telegramChatId, channel.telegramChatId);
  assert.equal(filter.usedAt, channel.connectedAt);
  assert.equal(grants[0].metadataJson.rightsConfirmed, true);
  assert.equal(grants[0].metadataJson.aiProcessing, true);
  assert.equal(await channelHasImportConsent(extended, channel), true);
  extended.productEvent.findFirst = async () => null;
  assert.equal(await recoverConnectionConsent(extended, channel), false);
  assert.equal(grants.length, 1);
  extended.productEvent.findFirst = async () => ({ metadataJson: { version: CHANNEL_RIGHTS_VERSION }, createdAt: new Date(channel.connectedAt.getTime()+1) });
  assert.equal(await recoverConnectionConsent(extended, channel), false);
  assert.equal(grants.length, 1);
});

test('historical ordinary image grant stays eligible only within its original scope', async () => {
  const { tx, grants } = store();
  grants.push({ userId: 'owner', metadataJson: { version: 'channel-ai-v1', scope: 'ordinary-images-only',
    chatId: channel.telegramChatId, connectedAt: channel.connectedAt.toISOString(), acceptedAt: channel.connectedAt.toISOString(),
    aiProcessing: true, rightsAndParticipantConsentAttested: true, adultParticipantsAttested: true, publicNonConfidentialAttested: true } });
  assert.equal(await channelHasImportConsent(tx, channel, false), true);
  assert.equal(await channelHasImportConsent(tx, channel, true), false);
  assert.equal(await channelHasImportConsent(tx, channel, true, true), false);
});
