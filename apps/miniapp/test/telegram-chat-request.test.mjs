import test from 'node:test';
import assert from 'node:assert/strict';
import { requestTelegramChat } from '../src/telegram-chat-request.ts';

test('cancel releases the SDK lock and a later selection succeeds', async () => {
  let callback;
  const sdk = { requestChat(_id, cb) { callback = cb; } };
  const first = requestTelegramChat(sdk, 'first');
  assert.equal(await requestTelegramChat(sdk, 'second'), 'busy');
  callback(false);
  assert.equal(await first, 'cancelled');
  const second = requestTelegramChat(sdk, 'second');
  callback(true);
  assert.equal(await second, 'sent');
});

test('SDK errors are classified without exposing their messages and allow retry', async () => {
  assert.equal(await requestTelegramChat({ requestChat() { throw new Error('WebAppRequestChatOpened'); } }, 'id'), 'busy');
  assert.equal(await requestTelegramChat({ requestChat() { throw new Error('private SDK details'); } }, 'id'), 'unavailable');
  assert.equal(await requestTelegramChat({ requestChat(_id, cb) { cb(true); } }, 'id'), 'sent');
});
