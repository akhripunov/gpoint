import test from 'node:test';
import assert from 'node:assert/strict';
import { canRemovePosts, OwnerPostRemovalController } from '../src/owner-post-removal.js';
import { createSession } from '../src/session.js';

test('post removal requires the single configured owner and an authenticated session', async () => {
  for (const [user, configured] of [[null, 'owner'], ['other', 'owner'], ['owner', ''], ['owner', 'owner,other'], ['owner', 'bad id']] as const)
    assert.equal(canRemovePosts(user, configured), false);
  assert.equal(canRemovePosts('owner', 'owner'), true);
  const old = process.env.GPOINT_CODEX_OWNER_USER_IDS;
  try {
    process.env.GPOINT_CODEX_OWNER_USER_IDS = 'owner';
    const controller = new OwnerPostRemovalController();
    const owner = createSession('owner'), other = createSession('other');
    assert.deepEqual(controller.access({ authorization: 'Bearer ' + owner }), { allowed: true });
    assert.deepEqual(controller.access({ authorization: 'Bearer ' + other }), { allowed: false });
    assert.deepEqual(controller.access({ authorization: 'Bearer invalid' }), { allowed: false });
    await assert.rejects(controller.remove({ authorization: 'Bearer ' + other }, 'post'), { status: 401 });
    await assert.rejects(controller.remove({}, 'post'), { status: 401 });
  } finally {
    if (old === undefined) delete process.env.GPOINT_CODEX_OWNER_USER_IDS;
    else process.env.GPOINT_CODEX_OWNER_USER_IDS = old;
  }
});
