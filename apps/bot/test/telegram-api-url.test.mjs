import assert from 'node:assert/strict';
import test from 'node:test';
import { telegramInternalUrl } from '../src/telegram-api-url.js';

test('production bot internal endpoints require HTTPS and fixed path', () => {
  assert.equal(telegramInternalUrl('update', { baseUrl: 'http://api:3000/internal/telegram/update', production: true }), null);
  assert.equal(telegramInternalUrl('update', { baseUrl: 'https://api.example.test/api/internal/telegram/update', production: true })?.href, 'https://api.example.test/api/internal/telegram/update');
  assert.equal(telegramInternalUrl('codex-approve', { baseUrl: 'https://api.example.test/api/internal/telegram/update', production: true })?.href, 'https://api.example.test/api/auth/codex/telegram/codex-approve');
  assert.equal(telegramInternalUrl('admin-summary', { baseUrl: 'https://api.example.test/api/internal/telegram/update', production: true })?.href, 'https://api.example.test/api/internal/telegram/admin-summary');
  assert.equal(telegramInternalUrl('chat-shared', { baseUrl: 'https://api.example.test/api/internal/telegram/update', production: true })?.href, 'https://api.example.test/api/internal/telegram/chat-shared');
  assert.equal(telegramInternalUrl('my-chat-member', { baseUrl: 'https://api.example.test/api/internal/telegram/update', production: true })?.href, 'https://api.example.test/api/internal/telegram/my-chat-member');
  assert.equal(telegramInternalUrl('stars/pre-checkout', { baseUrl: 'https://api.example.test/api/internal/telegram/update', production: true })?.href, 'https://api.example.test/api/telegram-stars/internal/pre-checkout');
  assert.equal(telegramInternalUrl('stars/successful-payment', { baseUrl: 'https://api.example.test/api/internal/telegram/update', production: true })?.href, 'https://api.example.test/api/telegram-stars/internal/successful-payment');
  assert.equal(telegramInternalUrl('update', { baseUrl: 'https://api.example.test/other', production: true }), null);
  assert.equal(telegramInternalUrl('update', { baseUrl: 'https://api.example.test/internal/telegram/update', production: true }), null);
});

test('local development permits loopback HTTP only; rejects credentials and URL modifiers', () => {
  assert.equal(telegramInternalUrl('update', { baseUrl: 'http://127.0.0.1:3000/internal/telegram/update' })?.href, 'http://127.0.0.1:3000/internal/telegram/update');
  assert.equal(telegramInternalUrl('update', { baseUrl: 'http://api:3000/internal/telegram/update' }), null);
  assert.equal(telegramInternalUrl('update', { baseUrl: 'https://user:pass@api.example.test/internal/telegram/update' }), null);
  assert.equal(telegramInternalUrl('update', { baseUrl: 'https://api.example.test/internal/telegram/update?token=x' }), null);
  assert.equal(telegramInternalUrl('update', { production: true }), null);
});

test('Stars test routes cannot target a hosted or production Core API', () => {
  assert.equal(telegramInternalUrl('update', { baseUrl: 'https://gpoint.one/internal/telegram/update', testMode: true }), null);
  assert.equal(telegramInternalUrl('stars/transaction', { baseUrl: 'https://gpoint.one/internal/telegram/update', testMode: true }), null);
  assert.equal(telegramInternalUrl('update', { baseUrl: 'http://127.0.0.1:3000/internal/telegram/update', testMode: true })?.href, 'http://127.0.0.1:3000/internal/telegram/update');
});
