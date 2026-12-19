import test from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { commentText, PostCommentsController } from '../src/post-comments.js';

test('comment text is bounded and rejects empty and control characters', () => {
  assert.equal(commentText('  hello  '), 'hello');
  for (const value of ['', '  ', 'a'.repeat(1001), '\u0000', null, 2]) {
    assert.throws(() => commentText(value), BadRequestException);
  }
  assert.equal(commentText('Привет 👋'), 'Привет 👋');
});
test('comment and report endpoints require authentication', async () => {
  const controller = new PostCommentsController();
  await assert.rejects(controller.list({}, 'post'), UnauthorizedException);
  await assert.rejects(controller.create({}, 'post', { text:'hello' }), UnauthorizedException);
  await assert.rejects(controller.remove({}, 'post', 'comment'), UnauthorizedException);
  await assert.rejects(controller.reportPost({}, 'post', { reason:'SPAM' }), UnauthorizedException);
});
