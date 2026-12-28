import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { translateFor, resolveLanguage, setLanguage, tr, formatNumber, formatDate, plural, supportedLanguages } from '../src/i18n/index.ts';

test('automatic detection and manual preference precedence', () => {
  assert.deepEqual(supportedLanguages, ['en', 'ru']);
  assert.equal(resolveLanguage(null, 'ru-RU'), 'ru');
  assert.equal(resolveLanguage(null, 'de'), 'en');
  assert.equal(resolveLanguage('en', 'ru'), 'en');
  assert.equal(resolveLanguage('ru', 'en'), 'ru');
  assert.equal(resolveLanguage(null, undefined), 'en');
});
test('translations, fallback and locale formatting', () => {
  setLanguage('ru');
  assert.equal(tr('Messages'), 'Сообщения');
  assert.equal(tr('Unknown user content'), 'Unknown user content');
  assert.equal(formatNumber(1234.5), new Intl.NumberFormat('ru').format(1234.5));
  assert.equal(formatDate(new Date('2026-01-01T12:00:00Z'), { year: 'numeric', timeZone: 'UTC' }), '2026');
  assert.equal(plural(2, { one: '{count} day', few: '{count} days', other: '{count} days' }), '2 days');
  setLanguage('en');
  assert.equal(tr('Messages'), 'Messages');
});
test('Russian dictionary covers English UI keys', () => {
  const en = JSON.parse(readFileSync(new URL('../src/i18n/en.json', import.meta.url)));
  const ru = JSON.parse(readFileSync(new URL('../src/i18n/ru.json', import.meta.url)));
  for (const key of Object.keys(en)) assert.ok(ru[key], 'Missing Russian: ' + key);
});

test('import removal actions and errors follow the selected language', () => {
  assert.equal(translateFor('ru', 'Remove from list'), 'Удалить из списка');
  assert.equal(translateFor('en', 'Remove from list'), 'Remove from list');
  assert.equal(translateFor('ru', 'Could not remove this import. Try again.'), 'Не удалось удалить запись из списка. Попробуйте снова.');
  assert.equal(translateFor('en', 'Could not remove this import. Try again.'), 'Could not remove this import. Try again.');
});

test('age gate follows Telegram and preserves explicit language preference', () => {
  const key = 'Confirm that you are at least 18. This is self-attestation, not document verification.';
  assert.equal(translateFor(resolveLanguage(null, 'en'), key), key);
  assert.match(translateFor(resolveLanguage(null, 'ru'), key), /^Подтвердите/);
  assert.equal(translateFor(resolveLanguage('en', 'ru'), 'I am 18+'), 'I am 18+');
  assert.equal(translateFor(resolveLanguage('ru', 'en'), 'I am 18+'), 'Мне 18+');
  assert.equal(translateFor(resolveLanguage(null, 'de'), 'I am 18+'), 'I am 18+');
});

test('automatic language uses only the current Telegram code, with English as fallback', () => {
  for (const [telegram, expected] of [
    ['ru', 'ru'], ['ru-RU', 'ru'], ['en-US', 'en'], ['es', 'en'], [undefined, 'en'], [null, 'en']
  ]) assert.equal(resolveLanguage(null, telegram), expected);
  assert.equal(resolveLanguage('ru', 'en'), 'ru');
  assert.equal(resolveLanguage('en', 'ru'), 'en');
  assert.equal(resolveLanguage('ru', undefined), 'ru');
});
