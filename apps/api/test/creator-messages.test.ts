import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BadRequestException, HttpException } from '@nestjs/common';
import { createSession } from '../src/session.js';
import { buildCreatorInboxItems, buildCreatorSessionSummaries, CreatorMessagesController, creatorMessagesPolicy, decodeCreatorMessagesCursor, encodeCreatorMessagesCursor, loadCreatorConversationPage } from '../src/creator-messages.js';

const tenantId = 'c569243a-9c15-46c1-8f29-c2b63bb7e164';
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

test('creator inbox remains fail-closed until its privacy version and feature gate are enabled', () => {
  const config = { ...process.env, GPOINT_CREATOR_MESSAGES_ENABLED: 'true', GPOINT_CREATOR_MESSAGES_POLICY_VERSION: 'v1', GPOINT_CHAT_POLICY_TENANT_ID: tenantId, GPOINT_CREATOR_MESSAGES_HISTORY_FROM: '2026-12-06T12:00:00Z' };
  assert.equal(creatorMessagesPolicy({ ...config, GPOINT_CREATOR_MESSAGES_ENABLED: undefined }), null);
  assert.equal(creatorMessagesPolicy({ ...config, GPOINT_CREATOR_MESSAGES_POLICY_VERSION: undefined }), null);
  assert.equal(creatorMessagesPolicy({ ...config, GPOINT_CREATOR_MESSAGES_HISTORY_FROM: undefined }), null);
  assert.equal(creatorMessagesPolicy({ ...config, GPOINT_CREATOR_MESSAGES_HISTORY_FROM: '2026-12-06' }), null);
  assert.equal(creatorMessagesPolicy({ ...config, GPOINT_CREATOR_MESSAGES_HISTORY_FROM: '2026-02-31T12:00:00Z' }), null);
  assert.deepEqual(creatorMessagesPolicy(config), { tenantId, version: 'v1', historyFrom: new Date('2026-12-06T12:00:00Z') });
});

test('creator session summaries include every text session only for the mapped instance, newest first', async () => {
  const instanceId = 'c569243a-9c15-46c1-8f29-c2b63bb7e164';
  const older = 'd66a9fe2-8038-4dcf-90c6-e9c4c6c11f23';
  const newer = 'e64d8760-cd41-47b2-94d0-f402d160f3d9';
  const summaries = await buildCreatorSessionSummaries({ async sessions() { return [
    { sessionId: older, instanceId, lastActiveAt: '2026-12-05T12:00:00Z', channel: 'text' as const },
    { sessionId: newer, instanceId, lastActiveAt: '2026-12-06T12:00:00Z', channel: 'text' as const },
    { sessionId: 'c85c8c0b-f24b-4b13-bb92-893c08a119cf', instanceId, lastActiveAt: '2026-12-06T12:01:00Z', channel: 'voice' as const },
    { sessionId: 'f85c8c0b-f24b-4b13-bb92-893c08a119cf', instanceId: 'foreign-instance', lastActiveAt: '2026-12-06T12:02:00Z', channel: 'text' as const },
  ]; } }, 'subscriber_1', 'creator_1', instanceId, new Date('2026-12-06T00:00:00Z'));
  assert.deepEqual(summaries.map((session) => session.id), [newer]);
});

test('ordinary subscriber send remains independent of optional creator-view consent', async () => {
  const source = await readFile(join(repoRoot, 'apps', 'api', 'src', 'messages.ts'), 'utf8');
  const start = source.indexOf("@Post('creator/:creatorId')");
  assert.notEqual(start, -1);
  const end = source.indexOf("\n}\n\n@Controller('age-assurance')", start);
  assert.notEqual(end, -1);
  assert.doesNotMatch(source.slice(start, end), /creatorVisibilityConsent|visibility-consent|gpointChatConsent/i);
});

test('creator conversation routes authorize through the owner and relationship mapping without per-dialog consent storage', async () => {
  const source = await readFile(join(repoRoot, 'apps', 'api', 'src', 'creator-messages.ts'), 'utf8');
  const listStart = source.indexOf("@Get('me/messages')");
  const listEnd = source.indexOf("@Get('me/messages/:subscriberId/sessions')", listStart);
  const list = source.slice(listStart, listEnd);
  assert.match(list, /this\.ownedCreator\(ownerId\)/);
  assert.match(list, /prisma\.erosRelationshipMapping\.findMany/);
  assert.doesNotMatch(list, /gpointChatConsent|creator_chat_visibility/);
  assert.doesNotMatch(source, /targetCreatorId|creator_chat_visibility/);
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

test('creator inbox does not expose a preview from before the approved effective date', async () => {
  const instanceId = 'c569243a-9c15-46c1-8f29-c2b63bb7e164';
  const eros = {
    async sessions() { return [
      { sessionId: 'd66a9fe2-8038-4dcf-90c6-e9c4c6c11f23', instanceId, lastActiveAt: '2026-12-07T12:00:00Z', channel: 'text' as const },
      { sessionId: 'e64d8760-cd41-47b2-94d0-f402d160f3d9', instanceId, lastActiveAt: '2026-12-05T12:00:00Z', channel: 'text' as const },
    ]; },
    async history() { return { messages: [{ id: 'old', role: 'user', content: 'must not be shown', sent_at: '2026-12-06T11:59:59Z' }], total: 1 }; },
  };
  const rows = [{ userId: 'subscriber_1', instanceId, user: { firstName: 'Synthetic', lastName: 'User', telegramUsername: null } }];
  const result = await buildCreatorInboxItems(rows, 'creator_1', eros, new Date('2026-12-06T12:00:00Z'));
  assert.equal(result[0], null);
});

test('creator session summaries and inbox counts exclude sessions before the approved effective date', async () => {
  const instanceId = 'c569243a-9c15-46c1-8f29-c2b63bb7e164';
  const summaries = await buildCreatorSessionSummaries({ async sessions() { return [
    { sessionId: 'd66a9fe2-8038-4dcf-90c6-e9c4c6c11f23', instanceId, lastActiveAt: '2026-12-07T12:00:00Z', channel: 'text' as const },
    { sessionId: 'e64d8760-cd41-47b2-94d0-f402d160f3d9', instanceId, lastActiveAt: '2026-12-05T12:00:00Z', channel: 'text' as const },
  ]; } }, 'subscriber_1', 'creator_1', instanceId, new Date('2026-12-06T12:00:00Z'));
  assert.deepEqual(summaries.map((session) => session.id), ['d66a9fe2-8038-4dcf-90c6-e9c4c6c11f23']);
  const inbox = await buildCreatorInboxItems([{ userId: 'subscriber_1', instanceId, user: { firstName: 'Synthetic', lastName: 'User', telegramUsername: null } }], 'creator_1', {
    async sessions() { return [
      { sessionId: 'd66a9fe2-8038-4dcf-90c6-e9c4c6c11f23', instanceId, lastActiveAt: '2026-12-07T12:00:00Z', channel: 'text' as const },
      { sessionId: 'e64d8760-cd41-47b2-94d0-f402d160f3d9', instanceId, lastActiveAt: '2026-12-05T12:00:00Z', channel: 'text' as const },
    ]; },
    async history() { return { messages: [{ id: 'm', role: 'user', content: 'Synthetic', sent_at: '2026-12-07T12:00:00Z' }], total: 1 }; },
  }, new Date('2026-12-06T12:00:00Z'));
  assert.equal(inbox[0]?.sessionCount, 1);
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
  const page = await loadCreatorConversationPage(eros, { subscriberId: 'subscriber_1', creatorId: 'creator_1', instanceId, sessionId, historyFrom: new Date('2026-12-06T12:00:25Z') });
  assert.equal(page.items.length, 25);
  assert.equal(page.nextCursor, null);
  if (page.nextCursor) await loadCreatorConversationPage(eros, { subscriberId: 'subscriber_1', creatorId: 'creator_1', instanceId, sessionId, before: page.nextCursor });
  assert.equal(calls.length, 1, 'pagination stops once the pre-policy history boundary is reached');
  assert.equal(calls[0].limit, 50);
  assert.equal(calls[0].before, undefined);
  await assert.rejects(loadCreatorConversationPage(eros, { subscriberId: 'subscriber_1', creatorId: 'creator_1', instanceId, sessionId: 'e64d8760-cd41-47b2-94d0-f402d160f3d9' }), (error: unknown) => error instanceof HttpException && error.getStatus() === 404);
  assert.equal(calls.length, 1);
});

test('production creator inbox returns closed state before any EROS or relationship lookup when the policy gate is off', async () => {
  const names = ['GPOINT_CREATOR_MESSAGES_ENABLED', 'GPOINT_CREATOR_MESSAGES_POLICY_VERSION', 'GPOINT_CHAT_POLICY_TENANT_ID', 'GPOINT_CREATOR_MESSAGES_HISTORY_FROM'] as const;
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
