import test from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, HttpException } from '@nestjs/common';
import { createSession } from '../src/session.js';
import { assertCreatorVisibilityConsent, buildCreatorInboxItems, CreatorMessagesController, creatorMessagesPolicy, creatorVisibilityConsentIsActive, decodeCreatorMessagesCursor, encodeCreatorMessagesCursor, loadCreatorConversationPage } from '../src/creator-messages.js';

const tenantId = 'c569243a-9c15-46c1-8f29-c2b63bb7e164';

test('creator inbox remains fail-closed until both the privacy policy version and explicit feature enablement exist', () => {
  assert.equal(creatorMessagesPolicy({ ...process.env, GPOINT_CREATOR_MESSAGES_ENABLED: undefined, GPOINT_CREATOR_MESSAGES_POLICY_VERSION: 'v1', GPOINT_CHAT_POLICY_TENANT_ID: tenantId }), null);
  assert.equal(creatorMessagesPolicy({ ...process.env, GPOINT_CREATOR_MESSAGES_ENABLED: 'true', GPOINT_CREATOR_MESSAGES_POLICY_VERSION: undefined, GPOINT_CHAT_POLICY_TENANT_ID: tenantId }), null);
  assert.deepEqual(creatorMessagesPolicy({ ...process.env, GPOINT_CREATOR_MESSAGES_ENABLED: 'true', GPOINT_CREATOR_MESSAGES_POLICY_VERSION: 'v1', GPOINT_CHAT_POLICY_TENANT_ID: tenantId }), { tenantId, version: 'v1' });
});

test('creator visibility requires exactly one current, unrevoked, version-matching subscriber consent', () => {
  const active = { purpose: 'creator_chat_visibility', policyVersion: 'v1', revokedAt: null };
  assert.equal(creatorVisibilityConsentIsActive([active], 'v1'), true);
  assert.equal(creatorVisibilityConsentIsActive([], 'v1'), false);
  assert.equal(creatorVisibilityConsentIsActive([{ ...active, revokedAt: new Date() }], 'v1'), false);
  assert.equal(creatorVisibilityConsentIsActive([{ ...active, revokedAt: new Date() }, active], 'v1'), true);
  assert.equal(creatorVisibilityConsentIsActive([{ ...active, policyVersion: 'old' }], 'v1'), false);
  assert.equal(creatorVisibilityConsentIsActive([active, active], 'v1'), false);
});

test('message sends require explicit visibility consent only when the reviewed feature gate is active', () => {
  assert.doesNotThrow(() => assertCreatorVisibilityConsent(false, false));
  assert.doesNotThrow(() => assertCreatorVisibilityConsent(true, true));
  assert.throws(() => assertCreatorVisibilityConsent(true, false), (error: unknown) => error instanceof HttpException && error.getStatus() === 403 && (error.getResponse() as { code?: string }).code === 'CREATOR_VISIBILITY_CONSENT_REQUIRED');
});

test('creator inbox cursor is opaque, bounded, and validates its timestamp and user key', () => {
  const cursor = encodeCreatorMessagesCursor({ updatedAt: '2026-12-06T12:00:00.000Z', userId: 'user_123' });
  assert.deepEqual(decodeCreatorMessagesCursor(cursor), { updatedAt: '2026-12-06T12:00:00.000Z', userId: 'user_123' });
  assert.equal(decodeCreatorMessagesCursor(undefined), null);
  for (const invalid of ['!', 'A'.repeat(513), Buffer.from('{"updatedAt":"bad","userId":"x"}').toString('base64url')]) {
    assert.throws(() => decodeCreatorMessagesCursor(invalid), BadRequestException);
  }
});

test('synthetic creator inbox lists only the mapped text instance and requests a one-message preview', async () => {
  const instanceId = 'c569243a-9c15-46c1-8f29-c2b63bb7e164';
  const sessionId = 'd66a9fe2-8038-4dcf-90c6-e9c4c6c11f23';
  const wrongSessionId = 'e64d8760-cd41-47b2-94d0-f402d160f3d9';
  const calls: Array<{ userId: string; sessionId: string; limit: number }> = [];
  const eros = {
    async sessions(userId: string) {
      assert.match(userId, /^[0-9a-f-]{36}$/);
      return [
        { sessionId: wrongSessionId, instanceId: '4c97ee26-679d-431c-9870-946da104efdd', lastActiveAt: '2026-12-06T12:05:00Z', channel: 'text' as const },
        { sessionId, instanceId, lastActiveAt: '2026-12-06T12:00:00Z', channel: 'text' as const },
        { sessionId: 'c85c8c0b-f24b-4b13-bb92-893c08a119cf', instanceId, lastActiveAt: '2026-12-06T12:01:00Z', channel: 'voice' as const },
      ];
    },
    async history(userId: string, selectedSession: string, limit: number) {
      calls.push({ userId, sessionId: selectedSession, limit });
      return { messages: [{ id: 'm-1', role: 'assistant', content: 'Synthetic preview only', sent_at: '2026-12-06T12:00:00Z' }], total: 1 };
    },
  };
  const result = await buildCreatorInboxItems([{ userId: 'subscriber_1', instanceId, user: { firstName: 'Synthetic', lastName: 'User', telegramUsername: null } }], 'creator_1', eros);
  assert.equal(result[0]?.id, sessionId);
  assert.equal(result[0]?.subscriberName, 'Synthetic User');
  assert.equal(result[0]?.lastMessagePreview, 'Synthetic preview only');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].sessionId, sessionId);
  assert.equal(calls[0].limit, 1);
});

test('system error contents are never disclosed in creator inbox or conversation history', async () => {
  const instanceId = 'c569243a-9c15-46c1-8f29-c2b63bb7e164';
  const sessionId = 'd66a9fe2-8038-4dcf-90c6-e9c4c6c11f23';
  const eros = {
    async sessions() { return [{ sessionId, instanceId, lastActiveAt: '2026-12-06T12:00:00Z', channel: 'text' as const }]; },
    async history() { return { messages: [{ id: 'm-error', role: 'system_error', content: 'internal stack trace', sent_at: '2026-12-06T12:00:00Z' }], total: 1 }; },
  };
  const rows = [{ userId: 'subscriber_1', instanceId, user: { firstName: 'Synthetic', lastName: 'User', telegramUsername: null } }];
  const inbox = await buildCreatorInboxItems(rows, 'creator_1', eros);
  const page = await loadCreatorConversationPage(eros, { subscriberId: 'subscriber_1', creatorId: 'creator_1', instanceId, sessionId });
  assert.equal(inbox[0]?.lastMessagePreview, 'Message could not be processed.');
  assert.equal(page.items[0]?.text, 'Message could not be processed. Please try again.');
  assert.doesNotMatch(JSON.stringify({ inbox, page }), /internal stack trace/);
});

test('creator inbox EROS fan-out stays within four concurrent subscribers per page', async () => {
  const instanceId = 'c569243a-9c15-46c1-8f29-c2b63bb7e164';
  let active = 0;
  let peak = 0;
  const tracked = async <T>(work: () => Promise<T>) => {
    active++;
    peak = Math.max(peak, active);
    try { await new Promise((resolve) => setTimeout(resolve, 3)); return await work(); }
    finally { active--; }
  };
  const eros = {
    async sessions() { return tracked(async () => [{ sessionId: 'd66a9fe2-8038-4dcf-90c6-e9c4c6c11f23', instanceId, lastActiveAt: '2026-12-06T12:00:00Z', channel: 'text' as const }]); },
    async history() { return tracked(async () => ({ messages: [], total: 0 })); },
  };
  const rows = Array.from({ length: 10 }, (_, index) => ({ userId: `subscriber_${index}`, instanceId, user: { firstName: 'Synthetic', lastName: String(index), telegramUsername: null } }));
  await buildCreatorInboxItems(rows, 'creator_1', eros);
  assert.ok(peak <= 4, `observed ${peak} active EROS session calls`);
});

test('synthetic creator history pages are read from EROS and reject session IDs outside the mapped instance', async () => {
  const instanceId = 'c569243a-9c15-46c1-8f29-c2b63bb7e164';
  const sessionId = 'd66a9fe2-8038-4dcf-90c6-e9c4c6c11f23';
  const calls: Array<{ sessionId: string; limit: number; before?: string }> = [];
  const eros = {
    async sessions() { return [{ sessionId, instanceId, lastActiveAt: '2026-12-06T12:00:00Z', channel: 'text' as const }]; },
    async history(_userId: string, requestedSession: string, limit: number, before?: string) {
      calls.push({ sessionId: requestedSession, limit, before });
      return { messages: Array.from({ length: 50 }, (_, index) => ({ id: `m-${index}`, role: index % 2 ? 'assistant' : 'user', content: `Synthetic message ${index}`, sent_at: new Date(Date.UTC(2026, 11, 6, 12, 0, index)).toISOString() })), total: 50 };
    },
  };
  const page = await loadCreatorConversationPage(eros, { subscriberId: 'subscriber_1', creatorId: 'creator_1', instanceId, sessionId });
  assert.equal(page.items.length, 50);
  assert.equal(page.nextCursor, 'eros-before:m-0');
  await loadCreatorConversationPage(eros, { subscriberId: 'subscriber_1', creatorId: 'creator_1', instanceId, sessionId, before: page.nextCursor! });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].limit, 50);
  assert.equal(calls[0].before, undefined);
  assert.equal(calls[1].before, 'm-0');
  await assert.rejects(loadCreatorConversationPage(eros, { subscriberId: 'subscriber_1', creatorId: 'creator_1', instanceId, sessionId: 'e64d8760-cd41-47b2-94d0-f402d160f3d9' }), (error: unknown) => error instanceof HttpException && error.getStatus() === 404);
  assert.equal(calls.length, 2);
});

test('production creator inbox returns closed state before any EROS or relationship lookup when the policy gate is off', async () => {
  const names = ['GPOINT_CREATOR_MESSAGES_ENABLED', 'GPOINT_CREATOR_MESSAGES_POLICY_VERSION', 'GPOINT_CHAT_POLICY_TENANT_ID'] as const;
  const before = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  for (const name of names) delete process.env[name];
  try {
    const token = createSession('owner-user');
    await assert.rejects(new CreatorMessagesController().list({ authorization: `Bearer ${token}` }), (error: unknown) => error instanceof HttpException && error.getStatus() === 404);
  } finally {
    for (const name of names) {
      const value = before[name];
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});
