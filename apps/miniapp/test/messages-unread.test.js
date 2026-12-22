import test from 'node:test';
import assert from 'node:assert/strict';
const policy=await import('../src/messages-unread-policy.js').catch(()=>({}));

test('badges hide zero, cap visual text and keep exact counts available separately',()=>{
  assert.equal(typeof policy.badgeText,'function','unread badge policy missing');
  for(const [n,want] of [[0,null],[1,'1'],[99,'99'],[100,'99+']])assert.equal(policy.badgeText(n),want);
});
test('system notices are displayed separately and never enter assistant read acknowledgements',()=>{
  assert.equal(typeof policy.chatMessagePresentation,'function','chat message presentation policy missing');
  assert.deepEqual(policy.chatMessagePresentation('user'),{side:'mine'});
  assert.deepEqual(policy.chatMessagePresentation('assistant'),{side:'theirs'});
  assert.deepEqual(policy.chatMessagePresentation('system'),{side:'system'});
});
test('polling spreads clients and backs off failures without unbounded retry delay',()=>{
  assert.equal(typeof policy.initialPollDelay,'function','unread polling policy missing');
  assert.equal(policy.initialPollDelay(()=>0),0);assert.equal(policy.initialPollDelay(()=>.9),2700);
  assert.equal(policy.unreadPollDelay(0),3000);assert.equal(policy.unreadPollDelay(1),3000);
  assert.equal(policy.unreadPollDelay(2),6000);assert.equal(policy.unreadPollDelay(20),60000);
});
