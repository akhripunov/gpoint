import assert from 'node:assert/strict';
import test from 'node:test';
import { ErosEngineClient } from '../src/eros-adapter.js';
import { erosMessageUuid, erosMessageUlid } from '../src/eros-message-identity.js';

// Eros uses the same 128 bits as Crockford ULID on SSE and hyphenated UUID in history.
// This published ULID example deliberately has non-RFC UUID version/variant bits.
const ulid = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const uuid = '01563e3a-b5d3-d676-4c61-efb99302bd5b';
const session = '7f43ff08-7bf9-5647-9dc2-bb4a46f8edc1';
const sent_at = '2026-10-22T08:00:00.000Z';
const message = { id: uuid, role: 'assistant', content: '', sent_at };
const secret = 'unit-test-read-cursor-secret-at-least-32-bytes';

test('SSE response uses the exact history UUID for all 128 bits of the ULID', async () => {
  const fetchImpl: typeof fetch = async (input) => String(input).includes('/history?')
    ? Response.json({ messages: [message], total: 1 }) : new Response([
    { type: 'meta', message_id: ulid, action_type: 'reply' },
    { type: 'delta', content: 'reply' }, { type: 'done' }, { type: 'final' },
  ].map(frame => `data: ${JSON.stringify(frame)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
  const client = new ErosEngineClient({ baseUrl: 'http://eros:8080', jwtSecret: secret,
    workerSigningSecret: secret, workerTenantId: '7f43ff08-7bf9-5647-9dc2-bb4a46f8edc5', fetchImpl });
  const reply = await client.sendMessage('7f43ff08-7bf9-5647-9dc2-bb4a46f8edc0', session,
    '7f43ff08-7bf9-5647-9dc2-bb4a46f8edc2', 'hello', { creatorId: '7f43ff08-7bf9-5647-9dc2-bb4a46f8edc3', instanceId: '7f43ff08-7bf9-5647-9dc2-bb4a46f8edc4' });
  assert.equal(reply.id, uuid);
  const history = await client.history('7f43ff08-7bf9-5647-9dc2-bb4a46f8edc0', session);
  assert.equal(reply.id, history.messages[0].id);
});

test('ULID conversion preserves every bit and rejects invalid encodings', () => {
  const pairs = [
    ['00000000000000000000000000', '00000000-0000-0000-0000-000000000000'],
    ['7ZZZZZZZZZZZZZZZZZZZZZZZZZ', 'ffffffff-ffff-ffff-ffff-ffffffffffff'],
    [ulid, uuid],
  ];
  for (const [encoded, hex] of pairs) {
    assert.equal(erosMessageUuid(encoded.toLowerCase()), hex);
    assert.equal(erosMessageUlid(hex.toUpperCase()), encoded);
  }
  for (const invalid of ['8' + '0'.repeat(25), '0'.repeat(25) + 'I', '0'.repeat(25) + 'U', '0'.repeat(25)]) {
    assert.equal(erosMessageUuid(invalid), null);
    assert.equal(erosMessageUlid(invalid), null);
  }
  assert.notEqual(erosMessageUuid('01ARZ3NDEKTSV4RRFFQ69G5FAW'), uuid);
});
