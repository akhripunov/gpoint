import assert from 'node:assert/strict';
import test from 'node:test';
import { createApi, createCodexTools } from '../src/index.js';

function fixture(responses: unknown[]) {
  const values = new Map<string, string>();
  const calls: Array<{ path: string; init?: RequestInit }> = [];
  const keychain = {
    async get(key: string) { return values.get(key) ?? null; },
    async set(key: string, value: string) { values.set(key, value); },
    async delete(key: string) { values.delete(key); },
  };
  const api = { async request<T>(path: string, init?: RequestInit) { calls.push({ path, init }); const next = responses.shift(); if (next instanceof Error) throw next; return next as T; } };
  return { tools: createCodexTools(api, keychain), values, calls };
}

test('Content Awareness preview uses the bound creator and never sends to ordinary messages', async () => {
  const { tools, values, calls } = fixture([{ searchPostIds: ['post'], contentTraitInjected: true }]);
  values.set('access-token', 'a'.repeat(43));
  values.set('access-expiry', new Date(Date.now() + 600_000).toISOString());
  values.set('creator-id', 'creator-1');
  assert.deepEqual(await tools.sendContentAwarenessPreview('What did you wear?'), { searchPostIds: ['post'], contentTraitInjected: true });
  assert.equal(calls[0].path, '/auth/codex/connection/creator-1/content-awareness-preview');
  assert.equal(JSON.parse(String(calls[0].init?.body)).text, 'What did you wear?');
  await assert.rejects(tools.sendContentAwarenessPreview(' '));
});

test('MCP connection persists device secret privately and surfaces only the short-lived Telegram link', async () => {
  const link = 'https://t.me/GPointBot?start=codex_' + 'T'.repeat(43);
  const { tools, values, calls } = fixture([{ deviceCode: 'x'.repeat(43), telegramLink: link, expiresIn: 300 }]);
  const result = await tools.connect('models-hub');
  assert.match(result, new RegExp(link.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.equal(result.includes('x'.repeat(43)), false);
  assert.equal(values.get('pending-device-code'), 'x'.repeat(43));
  assert.equal(JSON.parse(String(calls[0].init?.body)).creatorSlug, 'models-hub');
  await assert.rejects(tools.connect('../other'), /creator slug/);
});

test('MCP exchange keeps both credentials in Keychain and history uses the one bound creator', async () => {
  const { tools, values, calls } = fixture([{ status: 'connected', accessToken: 'a'.repeat(43), refreshToken: 'r'.repeat(43), accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshExpiresAt: new Date(Date.now() + 90_000_000).toISOString(), creatorId: 'creator/one' }, { items: [{ role: 'assistant', text: 'Exact history.', occurredAt: '2026-01-01T00:00:00Z' }] }]);
  values.set('pending-device-code', 'd'.repeat(43));
  assert.match(await tools.finish(), /Connected/);
  assert.equal(values.get('access-token'), 'a'.repeat(43));
  assert.equal(values.get('refresh-token'), 'r'.repeat(43));
  assert.equal(await tools.history(), 'AGATA [2026-01-01T00:00:00Z]: Exact history.');
  assert.equal(calls[1].path, '/messages/creator/creator%2Fone?limit=50');
  assert.equal(new Headers(calls[1].init?.headers).get('authorization'), `Bearer ${'a'.repeat(43)}`);
});

test('send returns AGATA text verbatim and disconnect revokes before removing credentials', async () => {
  const exact = '  The response, with punctuation!  ';
  const { tools, values, calls } = fixture([{ status: 'completed', response: { text: exact } }, { revoked: true }]);
  values.set('access-token', 'a'.repeat(43));
  values.set('access-expiry', new Date(Date.now() + 600_000).toISOString());
  values.set('refresh-token', 'r'.repeat(43));
  values.set('creator-id', 'creator-1');
  assert.equal(await tools.send('hello'), exact);
  assert.equal(JSON.parse(String(calls[0].init?.body)).text, 'hello');
  assert.match(calls[0].path, /^\/messages\/creator\/creator-1$/);
  assert.match(await tools.disconnect(), /revoked/);
  assert.deepEqual([...values.keys()], []);
});

test('pending send never claims the next shared-conversation reply as its own', async () => {
  const { tools, values, calls } = fixture([{ status: 'pending' }]);
  values.set('access-token', 'a'.repeat(43));
  values.set('access-expiry', new Date(Date.now() + 600_000).toISOString());
  values.set('creator-id', 'creator-1');
  const result = await tools.send('hello');
  assert.match(result, /still pending/);
  assert.equal(calls.length, 1);
});

test('parallel MCP sends reach GPoint in call order', async () => {
  const { tools, values, calls } = fixture([{ status: 'completed', response: { text: 'one' } }, { status: 'completed', response: { text: 'two' } }]);
  values.set('access-token', 'a'.repeat(43));
  values.set('access-expiry', new Date(Date.now() + 600_000).toISOString());
  values.set('creator-id', 'creator-1');
  assert.deepEqual(await Promise.all([tools.send('first'), tools.send('second')]), ['one', 'two']);
  assert.deepEqual(calls.map(call => JSON.parse(String(call.init?.body)).text), ['first', 'second']);
});

test('parallel calls rotate an expired refresh token only once', async () => {
  const { tools, values, calls } = fixture([
    { accessToken: 'b'.repeat(43), refreshToken: 's'.repeat(43), accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), creatorId: 'creator-1' },
    { items: [] }, { items: [] },
  ]);
  values.set('access-token', 'a'.repeat(43));
  values.set('access-expiry', new Date(Date.now() - 60_000).toISOString());
  values.set('refresh-token', 'r'.repeat(43));
  values.set('creator-id', 'creator-1');
  await Promise.all([tools.history(), tools.history()]);
  assert.equal(calls.filter(call => call.path === '/auth/codex/device/refresh').length, 1);
});

test('GPoint API URL rejects non-TLS non-loopback destinations', () => {
  assert.throws(() => createApi('http://gpoint.invalid'), /HTTPS/);
  assert.throws(() => createApi('https://user:pass@gpoint.invalid'), /credentials/);
  assert.throws(() => createApi('https://gpoint.invalid/?token=unsafe'), /credentials/);
  assert.doesNotThrow(() => createApi('http://127.0.0.1:3000'));
});

test('test-persona management uses a separate OWNER grant and preserves A/B subscriber isolation controls', async () => {
  const { tools, values, calls } = fixture([
    { deviceCode: 'd'.repeat(43), telegramLink: 'https://t.me/GPointBot?start=codex_' + 't'.repeat(43), expiresIn: 300, scope: 'TEST_PERSONA_MANAGEMENT' },
    { status: 'connected', scope: 'TEST_PERSONA_MANAGEMENT', accessToken: 'x'.repeat(43), refreshToken: 'y'.repeat(43), accessExpiresAt: new Date(Date.now() + 600_000).toISOString() },
    { items: [{ id: 'hidden_creator', displayName: 'Maya', slug: 'eros-test-maya', profile: { status: 'DRAFT', isTestPersona: true, erosGenomeId: 'genome' } }] },
    { items: [{ id: 'sub_a', slot: 'A', instanceId: null }, { id: 'sub_b', slot: 'B', instanceId: null }] },
    { subscriberId: 'sub_b', slot: 'B', erosUserId: 'eros_user_b', genomeId: 'genome', instanceId: 'instance_b', sessionId: 'session_b', isNew: true },
    { subscriberId: 'sub_b', response: { id: 'message', text: 'I remember only this subscriber.' } },
    { items: [{ role: 'assistant', text: 'I remember only this subscriber.' }] },
  ]);

  assert.match(await tools.connectTestPersonaManagement(), /hidden test personas only/);
  assert.equal(values.get('test-pending-device-code'), 'd'.repeat(43));
  assert.match(await tools.finishTestPersonaManagement(), /OWNER-approved hidden test-persona/);
  assert.equal(values.get('test-management-access-token'), 'x'.repeat(43));
  assert.equal(await tools.listTestPersonas().then(items => items[0].slug), 'eros-test-maya');
  const subscribers = await tools.ensureTestPersonaSubscribers('hidden_creator');
  assert.deepEqual(subscribers.items.map(item => item.slot), ['A', 'B']);
  assert.equal((await tools.startTestPersonaSession('hidden_creator', 'sub_b', true)).sessionId, 'session_b');
  const sent = await tools.sendTestPersonaMessage('hidden_creator', 'sub_b', 'What do you recall?', 'insights_only');
  assert.equal((sent as any).response.text, 'I remember only this subscriber.');
  await tools.readTestPersonaHistory('hidden_creator', 'sub_b');

  assert.equal(calls[0].path, '/auth/codex/test-personas/device/start');
  assert.equal(calls[1].path, '/auth/codex/device/exchange');
  assert.equal(calls[2].path, '/auth/codex/test-personas');
  assert.equal(calls[3].path, '/auth/codex/test-personas/hidden_creator/subscribers');
  assert.equal(JSON.parse(String(calls[4].init?.body)).forceNew, true);
  assert.equal(calls[5].path, '/auth/codex/test-personas/hidden_creator/subscribers/sub_b/messages');
  assert.equal(JSON.parse(String(calls[5].init?.body)).memoryScope, 'insights_only');
  assert.equal(new Headers(calls[5].init?.headers).get('authorization'), `Bearer ${'x'.repeat(43)}`);
  assert.equal(calls[6].path, '/auth/codex/test-personas/hidden_creator/subscribers/sub_b/history');
  assert.equal(values.has('access-token'), false, 'test management credentials never overwrite regular conversation credentials');
});

test('parallel test-persona calls rotate the scoped management token only once', async () => {
  const { tools, values, calls } = fixture([
    { accessToken: 'n'.repeat(43), refreshToken: 'q'.repeat(43), accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), scope: 'TEST_PERSONA_MANAGEMENT' },
    { items: [] },
    { items: [] },
  ]);
  values.set('test-management-access-token', 'o'.repeat(43));
  values.set('test-management-access-expiry', new Date(Date.now() - 60_000).toISOString());
  values.set('test-management-refresh-token', 'p'.repeat(43));

  await Promise.all([tools.listTestPersonas(), tools.listTestPersonas()]);
  assert.equal(calls.filter(({ path }) => path === '/auth/codex/device/refresh').length, 1);
  assert.equal(calls.filter(({ path }) => path === '/auth/codex/test-personas').length, 2);
  assert.equal(values.get('test-management-access-token'), 'n'.repeat(43));
});
