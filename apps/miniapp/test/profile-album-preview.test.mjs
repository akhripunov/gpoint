import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ModelProfileTile } from '../../../packages/contracts/src/model-profile-content.ts';
import { ShowcasePage } from '../../../packages/contracts/src/showcase.ts';

test('profile posts show the album count on one tile and link to the complete post', () => {
  const creator = { id: 'creator', slug: 'creator', displayName: 'Creator', bio: null, avatarUrl: null };
  const post = { id: 'album', isReel: false, caption: null, publishedAt: null, likesCount: 0,
    commentsCount: 0, likedByMe: false, creator, media: [1, 2, 3].map(n => ({
      id: String(n), kind: 'IMAGE', width: null, height: null, readUrl: '/image/' + n,
    })) };
  const html = renderToStaticMarkup(createElement(ShowcasePage, {
    data: { kind: 'model', id: 'creator', model: creator, items: [post], lang: 'en',
      loginEnabled: false, analyticsContainerId: null, nextCursor: null },
  }));
  assert.equal((html.match(/class="model-profile-tile"/g) ?? []).length, 1);
  assert.match(html, /href="\/post\/album"/);
  assert.match(html, /aria-label="3 media items"/);
  assert.match(html, /src="\/image\/1"/);
  assert.match(html, /model-profile-album-preview-3/);
  assert.match(html, /src="\/image\/2"/);
  assert.match(html, /src="\/image\/3"/);
  const single = renderToStaticMarkup(createElement(ModelProfileTile, { src: '/image/1', name: 'Creator', mediaCount: 1 }));
  assert.doesNotMatch(single, /model-profile-album-mark/);
  const button = renderToStaticMarkup(createElement(ModelProfileTile, { src: '/image/1', name: 'Creator', mediaCount: 2, onOpen() {} }));
  assert.match(button, /^<button/);
  assert.match(button, /aria-label="2 media items"/);
});

test('album previews show up to four items while retaining the total count', () => {
  for (const count of [2, 3, 4, 6]) {
    const previewMedia = Array.from({ length: Math.min(count, 4) }, (_, i) => ({ src: `/image/${i + 1}` }));
    const html = renderToStaticMarkup(createElement(ModelProfileTile, {
      src: '/image/1', name: 'Creator', mediaCount: count, previewMedia, href: '/post/album',
    }));
    assert.match(html, new RegExp(`model-profile-album-preview-${Math.min(count, 4)}`));
    assert.equal((html.match(/model-profile-album-cell/g) ?? []).length, Math.min(count, 4));
    assert.match(html, new RegExp(`aria-label="Creator · ${count} media items"`));
  }
});

test('profile tiles retain accessible media labels when grid captions are hidden', () => {
  const video = renderToStaticMarkup(createElement(ModelProfileTile, {
    src: '/video.mp4', kind: 'VIDEO', name: 'Creator', href: '/reel/1',
  }));
  assert.match(video, /aria-label="Creator reel"/);
  assert.match(video, /class="model-profile-video-label">Reel</);
  const album = renderToStaticMarkup(createElement(ModelProfileTile, {
    src: '/image.jpg', name: 'Creator', mediaCount: 3, href: '/post/1',
  }));
  assert.match(album, /aria-label="Creator · 3 media items"/);
  assert.match(album, /class="model-profile-album-count">3</);
});
