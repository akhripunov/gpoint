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
  assert.match(ui, /AuiIf condition=\{\(state\) => state\.thread\.isEmpty/);
  assert.match(ui, /AuiIf condition=\{\(state\) => !state\.thread\.isEmpty/);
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

test('creator inbox polls only the first bounded page; older pages load only on demand', async () => {
  const ui = await readFile(join(root, 'src', 'creator-messages-ui.tsx'), 'utf8');
  assert.match(ui, /creator-messages-inbox-first/);
  assert.match(ui, /creator-messages-inbox-older/);
  assert.match(ui, /enabled: false/);
  assert.match(ui, /refetchInterval: 30_000/);
  assert.match(ui, /refetchInterval: 15_000/);
  assert.match(ui, /creatorConversationSessions/);
  assert.match(ui, /Choose text session/);
  assert.equal((ui.match(/refetchIntervalInBackground: false/g) ?? []).length, 3);
});

test('ordinary Messages informs subscribers about the AI character and creator review without a separate consent step', async () => {
  const ui = await readFile(join(root, 'src', 'messages-ui.tsx'), 'utf8');
  assert.match(ui, /AI character/);
  assert.match(ui, /creator may read/i);
  assert.doesNotMatch(ui.match(/const canSend = ([^;]+);/)?.[1] ?? '', /visibility|consent/i);
  assert.doesNotMatch(ui, /visibility-consent|CreatorVisibilityConsent|creator_chat_visibility/);
});

test('login uses one age and versioned Terms/Privacy gate, with no per-chat date cutoff', async () => {
  const app = await readFile(join(root, 'src', 'main.tsx'), 'utf8');
  const start = app.indexOf('if (state === "ready" && (ageState === "required"');
  const end = app.indexOf('if (state === "ready" && ageState === "failed")', start);
  const gate = app.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(gate, /Подтвердите, что вам исполнилось 18 лет/);
  assert.match(gate, /общаетесь с ИИ-персонажем/);
  assert.match(gate, /Создатель может читать переписки своих персонажей/i);
  assert.match(gate, /Terms of Use/);
  assert.match(gate, /Privacy Policy/);
  assert.match(gate, /acceptCreatorPolicy\(notice\)/);
  assert.match(gate, /Мне 18\+, принимаю условия/);
  assert.equal((gate.match(/<button\b/g) ?? []).length, 1);
  assert.doesNotMatch(gate, /effectiveFrom|chat_history|long_term_memory|memoryOptIn/);
});

test('onboarding policy notice is versioned and does not depend on Creator Messages being enabled', async () => {
  const api = await readFile(join(root, '..', 'api', 'src', 'creator-messages.ts'), 'utf8');
  const notice = api.slice(api.indexOf('async function publishedGpointPolicy'), api.indexOf('async function hasAcceptedGpointPolicy'));
  assert.doesNotMatch(notice, /creatorMessagesPolicy\(|GPOINT_CREATOR_MESSAGES_ENABLED|HISTORY_FROM/);
  assert.match(notice, /GPOINT_CHAT_POLICY_TENANT_ID/);
  assert.match(notice, /gpointChatPolicyProfile\.findMany/);
  assert.match(notice, /status: 'active'/);
});

test('revoked or unauthorized creator history is hidden even when an older page remains cached', async () => {
  const ui = await readFile(join(root, 'src', 'creator-messages-ui.tsx'), 'utf8');
  assert.match(ui, /const accessClosed = accessRevoked \|\| isAccessClosed\(sessions.error\)/);
  assert.match(ui, /if \(accessClosed\) return \[\]/);
  assert.match(ui, /setAccessRevoked\(true\)/);
});

test('Creator Messages shows the concise description above search', async () => {
  const ui = await readFile(join(root, 'src', 'creator-messages-ui.tsx'), 'utf8');
  const heading = ui.match(/<header className="creator-messages-heading">([\s\S]*?)<\/header>/)?.[1] ?? '';
  assert.match(heading, /View conversations between your AI and subscribers\./);
  assert.doesNotMatch(heading, /CREATOR INBOX|<h2>/);
  assert.ok(ui.indexOf('creator-messages-heading') < ui.indexOf('creator-messages-search'));
});
