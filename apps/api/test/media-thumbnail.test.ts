import test from 'node:test';
import assert from 'node:assert/strict';
import { validVideoThumbnail, thumbnailUrl } from '../src/media-thumbnail.js';
test('video thumbnails remain within the original asset directory', () => {
  assert.equal(validVideoThumbnail('telegram/a/video','telegram/a/poster.jpg'),'telegram/a/poster.jpg');
  for(const key of [null,'telegram/b/poster.jpg','telegram/a/../b/poster.jpg','telegram/a/poster.svg','https://evil.test/poster.jpg'])
    assert.equal(validVideoThumbnail('telegram/a/video',key),null);
  assert.equal(thumbnailUrl('/media/assets/id?mini=cap'),'/media/assets/id?mini=cap&variant=thumbnail');
  assert.equal(thumbnailUrl('/media/assets/id'),'/media/assets/id?variant=thumbnail');
});
