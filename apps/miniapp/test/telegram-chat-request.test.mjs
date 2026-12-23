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

test('abandoning a missing native callback permits retry and ignores a late callback', async () => {
  const controller = new AbortController();
  let firstCallback, secondCallback;
  const first = requestTelegramChat({ requestChat(_id, cb) { firstCallback = cb; } }, 'first', controller.signal);
  controller.abort();
  const outcome = await Promise.race([first, new Promise(resolve => setImmediate(() => resolve('still-pending')))]);
  if (outcome === 'still-pending') firstCallback(false);
  assert.equal(outcome, 'cancelled');
  const second = requestTelegramChat({ requestChat(_id, cb) { secondCallback = cb; } }, 'second');
  firstCallback(true);
  assert.equal(await requestTelegramChat({ requestChat() {} }, 'third'), 'busy');
  secondCallback(true);
  assert.equal(await second, 'sent');
});

test('a missing callback is distinguished from an unsupported Telegram client', async (t) => {
  let timeout;
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    assert.equal(delay, 120_000);
    timeout = callback;
    return 0;
  });
  const pending = requestTelegramChat({ requestChat() {} }, 'id');
  timeout();
  assert.equal(await pending, 'timed-out');
  assert.equal(await requestTelegramChat({ requestChat(_id, cb) { cb(false); } }, 'retry'), 'cancelled');
});
