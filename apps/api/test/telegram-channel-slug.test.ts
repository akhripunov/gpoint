import test from 'node:test';
import assert from 'node:assert/strict';
import { channelSlug, shouldAssignFirstChannelSlug, uniqueChannelSlug } from '../src/telegram-channel-slug.js';

test('creator slug is derived as a URL-safe transliteration of the channel title', () => {
  assert.equal(channelSlug('Канал Кристины'), 'kanal-kristiny');
  assert.equal(channelSlug('  Café & Friends  '), 'cafe-friends');
  assert.equal(channelSlug('!!!'), 'creator');
});

test('slug collision handling selects the first free suffix within the length limit', async () => {
  const checked: string[] = [];
  const slug = await uniqueChannelSlug('A'.repeat(40), async candidate => {
    checked.push(candidate);
    return candidate === 'a'.repeat(40) || candidate === `${'a'.repeat(38)}-2`;
  });

  assert.equal(slug, `${'a'.repeat(38)}-3`);
  assert.deepEqual(checked, ['a'.repeat(40), `${'a'.repeat(38)}-2`, `${'a'.repeat(38)}-3`]);
  assert.ok(slug.length <= 40);
});

test('first-channel slug assignment is limited to never-connected draft or pending profiles', () => {
  assert.equal(shouldAssignFirstChannelSlug({ status: 'DRAFT' }), true);
  assert.equal(shouldAssignFirstChannelSlug({ status: 'PENDING' }), true);
  assert.equal(shouldAssignFirstChannelSlug({ status: 'APPROVED' }), false);
  assert.equal(shouldAssignFirstChannelSlug({ status: 'DRAFT', channelRegisteredAt: new Date() }), false);
  assert.equal(shouldAssignFirstChannelSlug({ status: 'DRAFT' }, { connectedAt: new Date() }), false);
  assert.equal(shouldAssignFirstChannelSlug({ status: 'DRAFT' }, { disconnectedAt: new Date() }), false);
  assert.equal(shouldAssignFirstChannelSlug({ status: 'DRAFT' }, { status: 'CONNECTED' }), false);
});
