import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  ensurePublicIdentity,
  generatedIdentityName,
  IDENTITY_ADJECTIVES,
  IDENTITY_NOUNS,
  IdentityValidationError,
  initialsForDisplayName,
  normalizeDisplayName,
  normalizePublicUsername,
  stableAvatarColor,
} from '../src/user-identity.js';

function identityStore(seed: Array<{ id: string; publicDisplayName: string | null; publicUsername: string | null }> = []) {
  const users = new Map(seed.map((user) => [user.id, { ...user }]));
  return {
    users,
    user: {
      async findUnique({ where }: { where: { id: string } }) { return users.get(where.id) ?? null; },
      async updateMany({ where, data }: { where: { id: string; publicDisplayName: string | null; publicUsername: string | null }; data: { publicDisplayName: string; publicUsername: string } }) {
        const current = users.get(where.id);
        if (!current || current.publicDisplayName !== where.publicDisplayName || current.publicUsername !== where.publicUsername) return { count: 0 };
        if ([...users.values()].some((user) => user.id !== current.id && user.publicUsername?.toLocaleLowerCase('en') === data.publicUsername.toLocaleLowerCase('en'))) throw Object.assign(new Error('unique'), { code: 'P2002' });
        users.set(current.id, { ...current, ...data });
        return { count: 1 };
      },
    },
  };
}

test('identity dictionaries are curated large pools and generated handles use their name plus four digits', () => {
  assert.ok(IDENTITY_ADJECTIVES.length >= 200);
  assert.ok(IDENTITY_NOUNS.length >= 200);
  assert.equal(new Set(IDENTITY_ADJECTIVES).size, IDENTITY_ADJECTIVES.length);
  assert.equal(new Set(IDENTITY_NOUNS).size, IDENTITY_NOUNS.length);
  const generated = generatedIdentityName(() => 0);
  assert.equal(generated.displayName, `${IDENTITY_ADJECTIVES[0]} ${IDENTITY_NOUNS[0]}`);
  assert.equal(generated.username, `${IDENTITY_ADJECTIVES[0].toLowerCase()}-${IDENTITY_NOUNS[0].toLowerCase()}-0000`);
});

test('normalizes editable public identity and rejects reserved or abusive names', () => {
  assert.equal(normalizeDisplayName('  Velvet   Harbor  '), 'Velvet Harbor');
  assert.equal(normalizePublicUsername('@Velvet-Harbor-7392'), 'velvet-harbor-7392');
  assert.throws(() => normalizeDisplayName('GPoint Official'), (error) => error instanceof IdentityValidationError && error.code === 'reserved_display_name');
  assert.throws(() => normalizeDisplayName('Fuck this'), (error) => error instanceof IdentityValidationError && error.code === 'blocked_display_name');
  assert.throws(() => normalizePublicUsername('support'), (error) => error instanceof IdentityValidationError && error.code === 'reserved_username');
  assert.throws(() => normalizePublicUsername('g-point-user'), (error) => error instanceof IdentityValidationError && error.code === 'reserved_username');
  assert.throws(() => normalizePublicUsername('hello_world'), (error) => error instanceof IdentityValidationError && error.code === 'invalid_username');
});

test('assigns a stable identity once and preserves an existing public alias', async () => {
  const store = identityStore([{ id: 'existing', publicDisplayName: 'Chosen Alias', publicUsername: 'chosen-alias-1234' }]);
  const first = await ensurePublicIdentity(store as any, 'existing');
  const second = await ensurePublicIdentity(store as any, 'existing');
  assert.deepEqual(second, first);
  assert.equal(first.displayName, 'Chosen Alias');
  assert.equal(first.username, 'chosen-alias-1234');
  assert.equal(first.initials, 'CA');
  assert.equal(first.avatarColor, stableAvatarColor('existing'));
  assert.equal(stableAvatarColor('existing'), stableAvatarColor('existing'));
  assert.ok(first.avatarColor >= 0 && first.avatarColor < 4, 'avatar color selects an approved GPoint token variant');
});

test('concurrent first logins converge on one generated identity without changing internal ID', async () => {
  const store = identityStore([{ id: 'user-id-unchanged', publicDisplayName: null, publicUsername: null }]);
  const random = (max: number) => max === 10_000 ? 1739 : 0;
  const [first, second] = await Promise.all([
    ensurePublicIdentity(store as any, 'user-id-unchanged', random),
    ensurePublicIdentity(store as any, 'user-id-unchanged', random),
  ]);
  assert.deepEqual(second, first);
  assert.equal(store.users.get('user-id-unchanged')?.id, 'user-id-unchanged');
  assert.equal(store.users.size, 1);
  assert.equal(first.username, `${IDENTITY_ADJECTIVES[0].toLowerCase()}-${IDENTITY_NOUNS[0].toLowerCase()}-1739`);
});

test('generated username collision retries with a new suffix and preserves the reserved handle', async () => {
  const store = identityStore([
    { id: 'first', publicDisplayName: null, publicUsername: null },
    { id: 'second', publicDisplayName: null, publicUsername: null },
  ]);
  await ensurePublicIdentity(store as any, 'first', () => 0);
  let draws = 0;
  const retryRandom = (max: number) => {
    const draw = draws++;
    return draw < 3 ? 0 : (draw % 3 === 0 ? 1 : 0);
  };
  const collided = await ensurePublicIdentity(store as any, 'second', retryRandom);
  assert.notEqual(collided.username, store.users.get('first')?.publicUsername);
  assert.match(collided.username, /-\d{4}$/);
});

test('existing selected display name survives lazy backfill when only username is missing', async () => {
  const store = identityStore([{ id: 'partial', publicDisplayName: 'Silver Moon', publicUsername: null }]);
  const identity = await ensurePublicIdentity(store as any, 'partial', () => 42);
  assert.equal(identity.displayName, 'Silver Moon');
  assert.equal(identity.username, 'silver-moon-0042');
});

test('identity migration is additive and enforces a case-insensitive handle index', async () => {
  const migration = await readFile(fileURLToPath(new URL('../../../packages/db/prisma/migrations/20261209100000_public_user_identity/migration.sql', import.meta.url)), 'utf8');
  assert.match(migration, /ADD COLUMN "publicDisplayName" TEXT/);
  assert.match(migration, /ADD COLUMN "publicUsername" TEXT/);
  assert.match(migration, /UNIQUE INDEX "User_publicUsername_ci_key"[\s\S]*lower\("publicUsername"\)/);
  assert.doesNotMatch(migration, /\b(DROP|DELETE|TRUNCATE|UPDATE)\b/i);
});
