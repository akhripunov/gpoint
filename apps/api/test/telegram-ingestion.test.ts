import test from 'node:test';
import assert from 'node:assert/strict';
import { ContentSanitizer } from '../src/content-sanitizer.js';
import { DeterministicSafetyProvider, isEligibleImport, sourceHash } from '../src/telegram-ingestion.js';
import { HttpSafetyProvider, UnconfiguredSafetyProvider } from '../src/safety-provider.js';
import { manualApprovalAllowed, publicationDecision, publicationStatus } from '../src/content-safety-policy.js';
import { HttpTranslationProvider } from '../src/translation-provider.js';

test('sanitizer preserves ordinary caption and removes outbound promotion', () => {
  const result = new ContentSanitizer().sanitize('Сегодня гуляла по Москве ❤️\nБольше фото: @example\nhttps://t.me/example');
  assert.equal(result.text, 'Сегодня гуляла по Москве ❤️');
  assert.equal(result.text.includes('t.me'), false);
  assert.equal(result.text.includes('@example'), false);
});
test('import policy supports AUTO, HASHTAG, MANUAL and opt-out', () => {
  assert.equal(isEligibleImport('AUTO', null, 'hello'), true);
  assert.equal(isEligibleImport('MANUAL', null, 'hello'), true);
  assert.equal(isEligibleImport('AUTO', null, 'hello', true), false);
  assert.equal(isEligibleImport('HASHTAG', '#gpoint', 'hello #gpoint', true), false);
  assert.equal(isEligibleImport('MANUAL', null, 'hello', true), false);
  assert.equal(isEligibleImport('HASHTAG', '#gpoint', 'hello #gpoint'), true);
  assert.equal(isEligibleImport('HASHTAG', '#gpoint', 'hello'), false);
  assert.equal(isEligibleImport('AUTO', null, 'hello #nogpoint'), false);
});
test('safety provider never treats explicit or uncertain markers as safe', async () => {
  const provider = new DeterministicSafetyProvider();
  assert.equal((await provider.classify({ text: '#explicit', mimeTypes: [] })).classification, 'EXPLICIT');
  assert.equal((await provider.classify({ text: '#uncertain', mimeTypes: [] })).classification, 'UNCERTAIN');
  assert.equal((await provider.classify({ text: 'ordinary', mimeTypes: [] })).classification, 'SAFE');
});
test('source versions are deterministic for translation invalidation', () => assert.equal(sourceHash('same'), sourceHash('same')));
test('unconfigured safety provider fails closed', async () => assert.equal((await new UnconfiguredSafetyProvider().classify({ text: 'ordinary', mimeTypes: [] })).classification, 'UNCERTAIN'));
test('canonical policy auto-publishes suggestive while preserving its class', () => {
  assert.equal(publicationDecision('SAFE'), 'AUTO_PUBLISH');
  assert.equal(publicationDecision('SUGGESTIVE'), 'AUTO_PUBLISH');
  assert.equal(publicationStatus('SUGGESTIVE', 'AUTO'), 'PUBLISHED');
  assert.equal(manualApprovalAllowed('SUGGESTIVE'), true);
});
test('canonical policy keeps uncertain and erotic pending and blocks explicit', () => {
  assert.equal(publicationDecision('UNCERTAIN'), 'PENDING_MODERATION');
  assert.equal(publicationDecision('EROTIC'), 'PENDING_MODERATION');
  assert.equal(publicationDecision('EXPLICIT'), 'BLOCKED');
  assert.equal(publicationStatus('EXPLICIT', 'AUTO'), 'PENDING_MODERATION');
  assert.equal(manualApprovalAllowed('EXPLICIT'), false);
  assert.equal(manualApprovalAllowed('EROTIC'), false);
});
test('http safety adapter maps taxonomy and low confidence to uncertain', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ classification: 'SAFE', confidence: 0.95 }), { status: 200 });
    assert.equal((await new HttpSafetyProvider('http://safety.test').classify({ text: 'x', mimeTypes: [] })).classification, 'SAFE');
    globalThis.fetch = async () => new Response(JSON.stringify({ classification: 'SAFE', confidence: 0.2 }), { status: 200 });
    assert.equal((await new HttpSafetyProvider('http://safety.test').classify({ text: 'x', mimeTypes: [] })).classification, 'UNCERTAIN');
    globalThis.fetch = async () => new Response('{bad', { status: 200 });
    assert.equal((await new HttpSafetyProvider('http://safety.test').classify({ text: 'x', mimeTypes: [] })).classification, 'UNCERTAIN');
  } finally { globalThis.fetch = original; }
});
test('http translation adapter returns provider output and safe fallback', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ text: 'English text' }), { status: 200 });
    const provider = new HttpTranslationProvider('http://translation.test');
    assert.deepEqual(await provider.translate('Русский', 'ru'), { text: 'English text', provider: 'external-http' });
    globalThis.fetch = async () => { throw new Error('offline'); };
    assert.deepEqual(await provider.translate('Русский', 'ru'), { text: 'Русский', provider: 'fallback-untranslated' });
  } finally { globalThis.fetch = original; }
});

test('restored Misskey cannot enable automatic publication without separate activation', async () => {
  const { safetyPublicationStatus } = await import('../src/content-safety-policy.js');
  const { safetyProviderFromEnv, UnconfiguredSafetyProvider } = await import('../src/safety-provider.js');
  const env = { GPOINT_SAFETY_PROVIDER: 'misskey-sensitive-detector', GPOINT_SAFETY_URL: 'http://detector', GPOINT_MISSKEY_ENABLED: 'false' };
  assert.ok(safetyProviderFromEnv(env) instanceof UnconfiguredSafetyProvider);
  assert.equal(safetyPublicationStatus('SAFE', 'AUTO', env), 'PENDING_MODERATION');
  assert.equal(safetyPublicationStatus('SUGGESTIVE', 'AUTO', { ...env, GPOINT_MISSKEY_ENABLED: 'true' }), 'PENDING_MODERATION');
  assert.equal(safetyPublicationStatus('UNCERTAIN', 'AUTO', { ...env, GPOINT_MISSKEY_PUBLICATION_ENABLED: 'true' }), 'PENDING_MODERATION');
});
