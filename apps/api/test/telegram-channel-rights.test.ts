import assert from 'node:assert/strict';
import test from 'node:test';
import { botCanPost, telegramApiTimeoutMs, userIsChannelAdmin } from '../src/telegram-channel.js';

test('ordinary channel administrator is accepted without promote-members permission', () => {
  assert.equal(userIsChannelAdmin({ status: 'administrator', can_manage_chat: true, can_promote_members: false }), true);
  assert.equal(userIsChannelAdmin({ status: 'administrator', can_post_messages: true, can_promote_members: false }), true);
});

test('channel selector only accepts channels and server checks bot state separately', () => {
  assert.equal(userIsChannelAdmin({ status: 'member' }), false);
  assert.equal(botCanPost(null), false);
  assert.equal(botCanPost({ status: 'administrator', can_post_messages: false }), false);
  assert.equal(botCanPost({ status: 'administrator', can_post_messages: true }), true);
  assert.equal(botCanPost({ status: 'creator', can_post_messages: true }), true);
});

test('Telegram preparation transport has a bounded timeout below the client watchdog', () => {
  assert.ok(telegramApiTimeoutMs <= 8_000);
});

test('existing channel verification checks both identities using read-only Bot API methods', async () => {
  const { verifyExistingChannelAccess } = await import('../src/telegram-channel.js');
  const calls: Array<[string, Record<string, unknown>]> = [];
  const api = async <T>(method: string, body: Record<string, unknown>): Promise<T> => {
    calls.push([method, body]);
    return (method === 'getChat' ? { id: '-100123', type: 'channel' } :
      method === 'getMe' ? { id: 42 } :
      body.user_id === '123' ? { status: 'administrator' } : { status: 'administrator', can_post_messages: true }) as T;
  };
  assert.deepEqual(await verifyExistingChannelAccess('-100123', '123', api), { status: 'CONNECTED' });
  assert.deepEqual(calls.map(([method]) => method), ['getChat', 'getChatMember', 'getMe', 'getChatMember']);
  assert.deepEqual(calls[3][1], { chat_id: '-100123', user_id: 42 });
});

test('existing channel verification rejects missing user or bot rights without writes', async () => {
  const { verifyExistingChannelAccess } = await import('../src/telegram-channel.js');
  for (const denied of ['user', 'bot']) {
    const api = async <T>(method: string, body: Record<string, unknown>): Promise<T> =>
      (method === 'getChat' ? { id: '-100123', type: 'channel' } : method === 'getMe' ? { id: 42 } :
        body.user_id === '123' ? { status: denied === 'user' ? 'member' : 'creator' } :
          { status: 'administrator', can_post_messages: denied !== 'bot' }) as T;
    await assert.rejects(verifyExistingChannelAccess('-100123', '123', api));
  }
});
