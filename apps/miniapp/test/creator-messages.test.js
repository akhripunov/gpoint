import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

test('Creator Messages uses the assistant-ui external runtime with read-only history and pagination', async () => {
  const ui = await readFile(join(root, 'src', 'creator-messages-ui.tsx'), 'utf8');
  assert.match(ui, /useExternalStoreRuntime/);
  assert.match(ui, /ThreadPrimitive\.Viewport/);
  assert.match(ui, /ThreadPrimitive\.LoadEarlier/);
  assert.match(ui, /className="creator-conversation gpoint-chat-layout"/);
  assert.match(ui, /className="creator-assistant-viewport gpoint-chat-scroll"/);
  assert.match(ui, /className="creator-message-list gpoint-chat-scroll"/);
  assert.match(ui, /creatorConversationHistory/);
  assert.match(ui, /isDisabled: true/);
  assert.doesNotMatch(ui, /ComposerPrimitive|sendCreatorMessage|AI Assistant Switch|Take over|Resume AI/);
});

test('Creator Dashboard Messages tab renders the real creator inbox instead of a placeholder', async () => {
  const platform = await readFile(join(root, 'src', 'platform-ui.tsx'), 'utf8');
  assert.match(platform, /lazy\(\(\) => import\("\.\/creator-messages-ui\.js"\)/);
  assert.match(platform, /tab === 'Messages' && <Suspense/);
  assert.doesNotMatch(platform, /Creator inbox is not connected yet/);
});

test('creator inbox and selected history refresh at bounded foreground intervals', async () => {
  const ui = await readFile(join(root, 'src', 'creator-messages-ui.tsx'), 'utf8');
  assert.match(ui, /refetchInterval: 30_000/);
  assert.match(ui, /refetchInterval: 15_000/);
  assert.equal((ui.match(/refetchIntervalInBackground: false/g) ?? []).length, 2);
});

test('subscriber is disclosed to before creator visibility consent is recorded', async () => {
  const ui = await readFile(join(root, 'src', 'messages-ui.tsx'), 'utf8');
  assert.match(ui, /AI character/);
  assert.match(ui, /creator may review/i);
  assert.match(ui, /AI character · your creator may review this chat with your permission/);
  assert.match(ui, /creatorVisibilityConsent/);
});
