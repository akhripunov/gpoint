import test from 'node:test';
import assert from 'node:assert/strict';
import { exploreCreatorDto, exploreProfileMediaUrls } from '../src/explore-dto.js';
import { creatorSearchHits, creatorSearchWhere } from '../src/creator-search.js';
import { reconcileTelegramChannelMetadata } from '../src/telegram-channel-metadata.js';
import { connectedChannelUpsertData } from '../src/telegram-channel-write.js';

const current = {
  id: 'channel-row',
  telegramChatId: '-10042',
  title: 'Models Hub',
  username: 'models_hub',
  description: 'Original Telegram description',
  photoFileUniqueId: 'old-photo',
  avatarMediaId: 'old-avatar',
};

test('reconnecting a channel preserves publication and pause settings', () => {
  const write = connectedChannelUpsertData('creator-a', {
    telegramChatId: '-10042',
    title: 'Models Hub',
    username: 'models_hub',
    description: 'Channel description',
    publicationMode: 'MINI_APP_AND_WEB', importPaused: false, importRequiresReview: false,
  });

  assert.equal(write.create.publicationMode, 'MINI_APP_AND_WEB');
  for (const key of ['publicationMode', 'importPaused', 'importRequiresReview']) assert.equal(key in write.update, false);
  assert.equal(write.update.telegramChatId, '-10042');
});

test('Telegram metadata refresh updates source-derived Creator fields without changing channel identity', () => {
  const result = reconcileTelegramChannelMetadata(current, {
    id: -10042,
    type: 'channel',
    title: 'Models Hub Official',
    username: 'models_hub_official',
    description: 'Updated Telegram description',
    photo: { big_file_id: 'photo-2', big_file_unique_id: 'photo-2-unique' },
  }, { displayName: 'Models Hub', profile: { bio: 'Original Telegram description' } });

  assert.deepEqual(result.channel, {
    title: 'Models Hub Official',
    username: 'models_hub_official',
    description: 'Updated Telegram description',
    photoFileUniqueId: 'photo-2-unique',
  });
  assert.deepEqual(result.creator, { displayName: 'Models Hub Official' });
  assert.deepEqual(result.profile, { bio: 'Updated Telegram description' });
});

test('Telegram title remains authoritative for Creator name while independent profile fields are preserved', () => {
  const result = reconcileTelegramChannelMetadata(current, {
    id: -10042,
    type: 'channel',
    title: 'New Telegram title',
    username: 'new_username',
    description: 'New Telegram description',
  }, { displayName: 'GPoint custom name', profile: { bio: 'GPoint custom biography' } });

  assert.equal(result.channel.title, 'New Telegram title');
  assert.equal(result.channel.username, 'new_username');
  assert.equal(result.channel.description, 'New Telegram description');
  assert.deepEqual(result.creator, { displayName: 'New Telegram title' });
  assert.deepEqual(result.profile, {});
});

test('legacy channels without a stored Telegram description preserve their existing GPoint bio', () => {
  const result = reconcileTelegramChannelMetadata({ ...current, description: null }, {
    id: -10042,
    type: 'channel',
    title: 'Models Hub',
    description: 'Telegram description discovered during recovery',
  }, { displayName: 'Models Hub', profile: { bio: 'Existing profile bio' } });

  assert.equal(result.channel.description, 'Telegram description discovered during recovery');
  assert.deepEqual(result.profile, {});
});

test('metadata refresh rejects a getChat response for another Telegram chat', () => {
  assert.throws(() => reconcileTelegramChannelMetadata(current, {
    id: -10043,
    type: 'channel',
    title: 'Wrong channel',
  }, { displayName: 'Models Hub', profile: { bio: 'Original Telegram description' } }), /chat identity mismatch/);
});

test('Explore cards receive the synchronized Telegram title, username, and description', () => {
  assert.deepEqual(exploreCreatorDto({
    id: 'creator-a',
    slug: 'models-hub',
    displayName: 'Models Hub Official',
    bio: 'Independent GPoint bio',
    vipPriceStars: null,
    telegramTitle: 'Models Hub Official',
    telegramUsername: 'models_hub_official',
    telegramDescription: 'Latest Telegram description',
  }, '/media/assets/avatar', '/media/assets/creator-cover'), {
    id: 'creator-a',
    slug: 'models-hub',
    displayName: 'Models Hub Official',
    bio: 'Independent GPoint bio',
    avatarUrl: '/media/assets/avatar',
    coverUrl: '/media/assets/creator-cover',
    verified: false,
    vipPriceStars: null,
    telegramTitle: 'Models Hub Official',
    telegramUsername: 'models_hub_official',
    telegramDescription: 'Latest Telegram description',
  });
});

test('Explore exposes only READY profile images owned by the creator that references them', async () => {
  let query: any;
  const media = await exploreProfileMediaUrls([
    { id: 'creator-a', avatarMediaId: 'avatar-a', coverMediaId: 'cover-a' },
    { id: 'creator-b', coverMediaId: 'cover-b' },
    { id: 'creator-c', coverMediaId: null },
  ], {
    mediaAsset: {
      findMany: async (args) => {
        query = args;
        return [
          { id: 'avatar-a', creatorId: 'creator-a' },
          { id: 'cover-a', creatorId: 'creator-a' },
          // Defensive check: even if a query adapter returns it, mismatched ownership is rejected.
          { id: 'cover-b', creatorId: 'creator-a' },
        ];
      },
    },
  });

  assert.deepEqual(media.avatars, new Map([['creator-a', '/media/assets/avatar-a']]));
  assert.deepEqual(media.covers, new Map([['creator-a', '/media/assets/cover-a']]));
  assert.deepEqual(query.where, {
    id: { in: ['avatar-a', 'cover-a', 'cover-b'] },
    creatorId: { in: ['creator-a', 'creator-b'] },
    status: 'READY',
    kind: 'IMAGE',
  });
});

test('creator search matches current Telegram channel metadata and returns it from PostgreSQL rows', () => {
  const where = creatorSearchWhere('models hub');
  assert.equal(where.OR.length, 5);
  assert.deepEqual(where.OR.slice(2).map((filter: any) => Object.keys(filter.telegramChannel.is).at(-1)), ['title', 'username', 'description']);
  assert.deepEqual(creatorSearchHits([{
    id: 'creator-a', displayName: 'Models Hub Official', slug: 'models-hub',
    telegramChannel: { status: 'CONNECTED', title: 'Models Hub Official', username: 'models_hub_official', description: 'Latest Telegram description' },
  }]), [{
    id: 'creator-a', displayName: 'Models Hub Official', slug: 'models-hub', type: 'creator',
    telegramTitle: 'Models Hub Official', telegramUsername: 'models_hub_official', telegramDescription: 'Latest Telegram description',
  }]);
});

test('creator search does not expose metadata from a disconnected Telegram channel', () => {
  assert.deepEqual(creatorSearchHits([{
    id: 'creator-a', displayName: 'Models Hub Official', slug: 'models-hub',
    telegramChannel: { status: 'DISCONNECTED', title: 'Old channel title', username: 'old_username', description: 'Old description' },
  }]), [{
    id: 'creator-a', displayName: 'Models Hub Official', slug: 'models-hub', type: 'creator',
    telegramTitle: null, telegramUsername: null, telegramDescription: null,
  }]);
});
