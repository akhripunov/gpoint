import test from 'node:test';
import assert from 'node:assert/strict';
import { paymentSupportReply, registerPaymentSupport } from '../src/telegram-stars.js';

test('payment support directs to the configured contact and fails closed otherwise', () => {
  assert.match(paymentSupportReply('mailto:payments@example.org'), /payments@example\.org/);
  assert.match(paymentSupportReply('https://t.me/ExampleSupport'), /transaction reference/);
  for (const url of ['', 'https://evil.example', 'https://t.me/ExampleSupport?x=1', 'mailto:x@example.org\nsecret']) {
    assert.equal(paymentSupportReply(url), 'Payment support is temporarily unavailable.');
  }
});

test('paysupport remains registered independently of purchase flags', async () => {
  let command, handler, reply;
  const bot = { command(name, fn) { command = name; handler = fn; } };
  registerPaymentSupport(bot, true, () => 'mailto:payments@example.org');
  assert.equal(command, 'paysupport');
  await handler({ reply: text => { reply = text; } });
  assert.match(reply, /payments@example\.org/);
  command = undefined;
  registerPaymentSupport(bot, false, () => undefined);
  assert.equal(command, undefined);
});
