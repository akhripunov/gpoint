import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ShowcasePage } from '../../../packages/contracts/src/showcase.ts';

test('public web posts use the shared album layouts and preserve media order', () => {
  const creator = { id: 'creator', slug: 'creator', displayName: 'Creator', bio: null, avatarUrl: null };
  for (const count of [1, 2, 3, 4, 5, 6]) {
    const media = Array.from({ length: count }, (_, i) => ({
      id: String(i), kind: i === 1 ? 'VIDEO' : 'IMAGE', width: null, height: null, readUrl: '/media/' + i,
    }));
    const post = { id: 'post', isReel: false, caption: null, publishedAt: null, likesCount: 0,
      commentsCount: 0, likedByMe: false, creator, media };
    const html = renderToStaticMarkup(createElement(ShowcasePage, {
      data: { kind: 'feed', id: null, lang: 'en', loginEnabled: false, analyticsContainerId: null,
        items: [post], nextCursor: null },
    }));
    assert.match(html, /class="post-card-media/);
    assert.equal(html.includes('post-card-album"'), count > 1 && count !== 2 && count !== 3);
    assert.equal(html.includes('post-card-album-two'), count === 2);
    assert.equal(html.includes('post-card-album-three'), count === 3);
    const urls = [...html.matchAll(/src="(\/media\/\d+)"/g)].map(match => match[1]);
    assert.deepEqual(urls, media.map(item => item.readUrl));
  }
});
