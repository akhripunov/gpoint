import test from 'node:test';
import assert from 'node:assert/strict';
import { miniAppPostPath, miniAppPostIdFromLocation, miniAppViewPath, miniAppViewFromLocation, miniAppLaunchFromLocation, miniAppTelegramReopenUrl } from '../src/miniapp-location.js';

test('post links retain the Mini App shell and restore the selected post', () => {
  const url = new URL(miniAppPostPath('post123'), 'https://gpoint.one');
  assert.equal(url.pathname, '/miniapp');
  assert.equal(miniAppPostIdFromLocation(url.pathname, url.search), 'post123');
  assert.equal(miniAppPostIdFromLocation('/post/post123', ''), 'post123');
  assert.equal(miniAppPostIdFromLocation('/miniapp', '?gpointLaunch=post_bad%20id'), null);
});
test('main tabs stay inside the Mini App and restore on reload', () => {
  for (const view of ['for-you', 'reels', 'explore', 'following', 'vip', 'stars', 'account', 'settings']) {
    const url = new URL(miniAppViewPath(view), 'https://gpoint.one');
    assert.equal(url.pathname, '/miniapp');
    assert.equal(miniAppViewFromLocation(url.pathname, url.search), view);
  }
  assert.equal(miniAppViewFromLocation('/model/alina', '?gpointView=reels'), null);
  assert.equal(miniAppViewFromLocation('/miniapp', '?gpointView=admin'), 'for-you');
});

test('explicit views override stale Telegram launch parameters on reload', () => {
  assert.equal(miniAppLaunchFromLocation('?gpointView=reels', 'model_alina'), null);
  assert.equal(miniAppLaunchFromLocation('?gpointLaunch=post_123', 'model_alina'), 'post_123');
  assert.equal(miniAppLaunchFromLocation('', 'model_alina'), 'model_alina');
});
test('reopening a shared item requires a valid Telegram launch target', () => {
  assert.equal(miniAppTelegramReopenUrl('?gpointLaunch=post_123'), 'https://t.me/gpointappbot?startapp=post_123');
  assert.equal(miniAppTelegramReopenUrl('?gpointLaunch=model_alina'), 'https://t.me/gpointappbot?startapp=model_alina');
  assert.equal(miniAppTelegramReopenUrl('?gpointLaunch=https%3A%2F%2Fexample.com'), null);
  assert.equal(miniAppTelegramReopenUrl('', '/messages/alina'), 'https://t.me/gpointappbot?startapp=message_alina');
});

import { miniAppModelProfilePath, miniAppModelRouteFromLocation, canonicalModelProfileUrl } from '../src/model-routing.js';
test('model links retain the Mini App shell while public shares remain canonical', () => {
  const url = new URL(miniAppModelProfilePath('models_hub'), 'https://gpoint.one');
  assert.equal(url.pathname, '/miniapp');
  assert.deepEqual(miniAppModelRouteFromLocation(url.pathname, url.search), { screen: 'profile', handle: 'models_hub' });
  assert.deepEqual(miniAppModelRouteFromLocation('/model/alina', ''), { screen: 'profile', handle: 'alina' });
  assert.deepEqual(miniAppModelRouteFromLocation('/miniapp', '?gpointLaunch=model_not%20valid'), { screen: 'home' });
  assert.equal(canonicalModelProfileUrl('models_hub'), 'https://gpoint.one/model/models_hub');
});
