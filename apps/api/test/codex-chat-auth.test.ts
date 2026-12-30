import assert from 'node:assert/strict';
import test from 'node:test';

test('OWNER allowlist is exact and fails closed when unset', async () => {
  const auth = await import('../src/codex-chat-auth.js');
  assert.deepEqual([...auth.parseCodexOwnerUserIds(undefined)], []);
  const allowlist = auth.parseCodexOwnerUserIds('owner-1, owner-2');
  assert.equal(auth.isCodexOwnerAllowed('owner-1', allowlist), true);
  assert.equal(auth.isCodexOwnerAllowed('owner-3', allowlist), false);
  assert.equal(auth.isCodexOwnerAllowed('', allowlist), false);
});

test('test persona creator allowlist accepts only exact IDs and ignores malformed entries', async () => {
  const { parseCodexTestCreatorIds } = await import('../src/codex-chat-auth.js');
  assert.deepEqual([...parseCodexTestCreatorIds(undefined)], []);
  assert.deepEqual([...parseCodexTestCreatorIds('test-creator-1, bad id, test-creator-2')], ['test-creator-1', 'test-creator-2']);
});

test('device approval requires allowlist, approved creator and existing owner history', async () => {
  const { createCodexDeviceAuthorizationStore } = await import('../src/codex-chat-auth.js');
  let now = 1_000;
  const store = createCodexDeviceAuthorizationStore({
    now: () => now,
    randomSecret: () => 'a'.repeat(43),
    randomUserCode: () => 'ABCD-EFGH',
  });
  const request = store.start();
  assert.equal(store.approve(request.userCode, {
    userId: 'owner-1', creatorId: 'creator-1', isOwner: false, creatorApproved: true, hasExistingConversation: true,
  }), false);
  assert.equal(store.approve(request.userCode, {
    userId: 'owner-1', creatorId: 'creator-1', isOwner: true, creatorApproved: false, hasExistingConversation: true,
  }), false);
  assert.equal(store.approve(request.userCode, {
    userId: 'owner-1', creatorId: 'creator-1', isOwner: true, creatorApproved: true, hasExistingConversation: false,
  }), false);
  assert.equal(store.approve(request.userCode, {
    userId: 'owner-1', creatorId: 'creator-1', isOwner: true, creatorApproved: true, hasExistingConversation: true,
  }), true);
  assert.deepEqual(store.consume(request.deviceCode), { userId: 'owner-1', creatorId: 'creator-1' });
  assert.equal(store.consume(request.deviceCode), null);
  now += 1;
});

test('device code expires and cannot be approved or exchanged afterward', async () => {
  const { createCodexDeviceAuthorizationStore } = await import('../src/codex-chat-auth.js');
  let now = 10_000;
  const store = createCodexDeviceAuthorizationStore({ now: () => now, randomSecret: () => 'b'.repeat(43), randomUserCode: () => 'WXYZ-1234' });
  const request = store.start();
  now = request.expiresAt;
  assert.equal(store.approve(request.userCode, {
    userId: 'owner-1', creatorId: 'creator-1', isOwner: true, creatorApproved: true, hasExistingConversation: true,
  }), false);
  assert.equal(store.consume(request.deviceCode), null);
});

test('Codex credential is restricted to history and send for its exact creator', async () => {
  const { isAllowedCodexMessageRequest } = await import('../src/codex-chat-auth.js');
  assert.equal(isAllowedCodexMessageRequest('GET', '/messages/creator/creator-1?limit=50', 'creator-1'), true);
  assert.equal(isAllowedCodexMessageRequest('POST', '/messages/creator/creator-1', 'creator-1'), true);
  assert.equal(isAllowedCodexMessageRequest('GET', '/messages/creator/creator-2', 'creator-1'), false);
  assert.equal(isAllowedCodexMessageRequest('POST', '/messages/creator/creator-1/read', 'creator-1'), false);
  assert.equal(isAllowedCodexMessageRequest('GET', '/messages', 'creator-1'), false);
  assert.equal(isAllowedCodexMessageRequest('POST', '/creator/me/profile', 'creator-1'), false);
});

test('credential storage uses a one-way digest, not the bearer text', async () => {
  const { hashCodexCredential } = await import('../src/codex-chat-auth.js');
  const first = hashCodexCredential('opaque-secret');
  assert.notEqual(first, 'opaque-secret');
  assert.equal(hashCodexCredential('opaque-secret'), first);
  assert.notEqual(hashCodexCredential('other-secret'), first);
});

test('Telegram authorization requires an exact private chat identity and unmodified deep-link challenge', async () => {
  const { validateTelegramCodexApproval } = await import('../src/codex-chat-auth.js');
  const payload = 'A'.repeat(43);
  assert.deepEqual(validateTelegramCodexApproval({ payload, chat: { id: 123, type: 'private' }, from: { id: 123 } }), { payload, telegramUserId: '123' });
  assert.equal(validateTelegramCodexApproval({ payload, chat: { id: 123, type: 'group' }, from: { id: 123 } }), null);
  assert.equal(validateTelegramCodexApproval({ payload, chat: { id: 124, type: 'private' }, from: { id: 123 } }), null);
  assert.equal(validateTelegramCodexApproval({ payload: `${payload}=`, chat: { id: 123, type: 'private' }, from: { id: 123 } }), null);
  assert.equal(validateTelegramCodexApproval({ payload, chat: { id: '9223372036854775808', type: 'private' }, from: { id: '9223372036854775808' } }), null);
  assert.equal(validateTelegramCodexApproval({ payload, chat: { id: 123, type: 'private' } }), null);
});

test('bot callback webhook secret is required and compared exactly', async () => {
  const { validTelegramWebhookSecret } = await import('../src/codex-chat-auth.js');
  assert.equal(validTelegramWebhookSecret('secret', 'secret'), true);
  assert.equal(validTelegramWebhookSecret(undefined, 'secret'), false);
  assert.equal(validTelegramWebhookSecret('secret', undefined), false);
  assert.equal(validTelegramWebhookSecret('Secret', 'secret'), false);
});

test('device-start rate key trusts forwarded IP only from explicitly trusted proxies', async () => {
  const { parseCodexTrustedProxyIps, resolveCodexDeviceStartRateKey } = await import('../src/codex-chat-auth.js');
  assert.equal(parseCodexTrustedProxyIps(undefined), null);
  assert.equal(parseCodexTrustedProxyIps('not-an-ip'), null);
  assert.deepEqual([...parseCodexTrustedProxyIps('none')!], []);
  assert.deepEqual([...parseCodexTrustedProxyIps('198.51.100.10, ::1')!], ['198.51.100.10', '::1']);
  assert.equal(resolveCodexDeviceStartRateKey({ peerIp: '198.51.100.10', forwardedFor: '203.0.113.7' }, { production: true, trustedProxyIps: null }), null);
  assert.equal(resolveCodexDeviceStartRateKey({ peerIp: '198.51.100.10', forwardedFor: '203.0.113.7' }, { production: true, trustedProxyIps: new Set() }), '198.51.100.10');
  assert.equal(resolveCodexDeviceStartRateKey({ peerIp: '198.51.100.10', forwardedFor: '203.0.113.7' }, { production: true, trustedProxyIps: new Set(['198.51.100.10']) }), '203.0.113.7');
  assert.equal(resolveCodexDeviceStartRateKey({ peerIp: '198.51.100.10', forwardedFor: '192.0.2.99, 203.0.113.7, 192.0.2.9' }, { production: true, trustedProxyIps: new Set(['198.51.100.10', '192.0.2.9']) }), '203.0.113.7');
  assert.equal(resolveCodexDeviceStartRateKey({ peerIp: '198.51.100.10', forwardedFor: '203.0.113.7' }, { production: true, trustedProxyIps: new Set(['198.51.100.11']) }), '198.51.100.10');
  assert.equal(resolveCodexDeviceStartRateKey({ peerIp: '198.51.100.10', forwardedFor: 'not-an-ip' }, { production: true, trustedProxyIps: new Set(['198.51.100.10']) }), null);
  assert.equal(resolveCodexDeviceStartRateKey({ peerIp: '198.51.100.10', forwardedFor: '192.0.2.9' }, { production: true, trustedProxyIps: new Set(['198.51.100.10', '192.0.2.9']) }), null);
  assert.equal(resolveCodexDeviceStartRateKey({ peerIp: '198.51.100.10', forwardedFor: '203.0.113.7' }, { production: false, trustedProxyIps: null }), '198.51.100.10');
});

test('scoped message resolution rejects wrong creator, expired, revoked and non-allowlisted grants', async () => {
  const { hashCodexCredential, resolveCodexMessageSession } = await import('../src/codex-chat-auth.js');
  const now = 5_000;
  const row = {
    id: 'connection-1', userId: 'owner-1', creatorId: 'creator-1',
    accessTokenHash: hashCodexCredential('access-1'), accessExpiresAt: now + 1_000,
    refreshExpiresAt: now + 50_000, revokedAt: null,
  };
  const deps = {
    now: () => now,
    ownerUserIds: new Set(['owner-1']),
    findByAccessTokenHash: async (hash: string) => hash === row.accessTokenHash ? row : null,
    isCurrentCreatorOwner: async (userId: string, creatorId: string) => userId === row.userId && creatorId === row.creatorId,
  };
  assert.deepEqual(await resolveCodexMessageSession('access-1', 'creator-1', 'read', deps), {
    connectionId: 'connection-1', userId: 'owner-1',
  });
  assert.equal(await resolveCodexMessageSession('access-1', 'creator-2', 'read', deps), null);
  assert.deepEqual(await resolveCodexMessageSession('access-1', 'creator-1', 'revoke', deps), { connectionId: 'connection-1', userId: 'owner-1' });
  assert.equal(await resolveCodexMessageSession('unknown', 'creator-1', 'read', deps), null);
  assert.equal(await resolveCodexMessageSession('access-1', 'creator-1', 'read', {
    ...deps, ownerUserIds: new Set(['another-owner']),
  }), null);
  assert.equal(await resolveCodexMessageSession('access-1', 'creator-1', 'read', {
    ...deps, findByAccessTokenHash: async () => ({ ...row, accessExpiresAt: now }),
  }), null);
  assert.equal(await resolveCodexMessageSession('access-1', 'creator-1', 'read', {
    ...deps, findByAccessTokenHash: async () => ({ ...row, revokedAt: new Date(now) }),
  }), null);
  assert.equal(await resolveCodexMessageSession('access-1', 'creator-1', 'read', {
    ...deps, isCurrentCreatorOwner: async () => false,
  }), null, 'read must stop when CreatorOwner has been removed');
  assert.equal(await resolveCodexMessageSession('access-1', 'creator-1', 'send', {
    ...deps, isCurrentCreatorOwner: async () => false,
  }), null, 'send must stop when CreatorOwner has been removed');
  assert.deepEqual(await resolveCodexMessageSession('access-1', 'creator-1', 'revoke', {
    ...deps, isCurrentCreatorOwner: async () => false,
  }), { connectionId: 'connection-1', userId: 'owner-1' }, 'former owners must be able to revoke their stale grant');
  assert.equal(await resolveCodexMessageSession('access-1', 'creator-1', 'read', {
    now: deps.now, ownerUserIds: deps.ownerUserIds, findByAccessTokenHash: deps.findByAccessTokenHash,
  }), null, 'missing ownership lookup must fail closed');
});

test('refresh authorization is revoked when current creator ownership is gone', async () => {
  const { isCodexRefreshOwnerCurrent } = await import('../src/codex-chat-auth.js');
  assert.equal(await isCodexRefreshOwnerCurrent('owner-1', 'creator-1', new Set(['owner-1']), async () => true), true);
  assert.equal(await isCodexRefreshOwnerCurrent('owner-1', 'creator-1', new Set(['owner-1']), async () => false), false);
  assert.equal(await isCodexRefreshOwnerCurrent('owner-1', 'creator-1', new Set(), async () => true), false);
});

test('test-persona management grant can reach only an owner-owned hidden draft test persona', async () => {
  const { hashCodexCredential, resolveCodexTestPersonaManagementSession } = await import('../src/codex-chat-auth.js');
  const now = 10_000;
  const grant = {
    id: 'test-grant-1', userId: 'owner-1', accessTokenHash: hashCodexCredential('test-management-token'),
    accessExpiresAt: now + 1_000, revokedAt: null,
  };
  const deps = {
    now: () => now,
    ownerUserIds: new Set(['owner-1']),
    findByAccessTokenHash: async (hash: string) => hash === grant.accessTokenHash ? grant : null,
    ownsHiddenDraftTestPersona: async (userId: string, creatorId: string) => userId === 'owner-1' && creatorId === 'test-draft-1',
  };

  assert.deepEqual(await resolveCodexTestPersonaManagementSession('test-management-token', 'test-draft-1', deps), {
    grantId: 'test-grant-1', userId: 'owner-1',
  });
  assert.equal(await resolveCodexTestPersonaManagementSession('test-management-token', 'production-persona', deps), null);
  assert.equal(await resolveCodexTestPersonaManagementSession('unknown', 'test-draft-1', deps), null);
  assert.equal(await resolveCodexTestPersonaManagementSession('test-management-token', 'test-draft-1', { ...deps, ownerUserIds: new Set() }), null);
  assert.equal(await resolveCodexTestPersonaManagementSession('test-management-token', 'test-draft-1', { ...deps, ownsHiddenDraftTestPersona: async () => false }), null);
  assert.equal(await resolveCodexTestPersonaManagementSession('test-management-token', 'test-draft-1', { ...deps, findByAccessTokenHash: async () => ({ ...grant, revokedAt: new Date(now) }) }), null);
  assert.equal(await resolveCodexTestPersonaManagementSession('test-management-token', 'test-draft-1', { ...deps, findByAccessTokenHash: async () => ({ ...grant, accessExpiresAt: now }) }), null);
});

test('relationship reset Telegram approval requires explicit confirmation and the exact requesting owner', async () => {
  const { approveCodexDeviceWithTelegram } = await import('../src/codex-chat.js');
  const { hashCodexCredential } = await import('../src/codex-chat-auth.js');
  const previous = { webhook: process.env.TELEGRAM_WEBHOOK_SECRET, owners: process.env.GPOINT_CODEX_OWNER_USER_IDS,
    pairs: process.env.GPOINT_OWNER_TEST_RESET_PAIRS };
  process.env.TELEGRAM_WEBHOOK_SECRET = 'test-webhook-secret';
  process.env.GPOINT_CODEX_OWNER_USER_IDS = 'owner-1';
  process.env.GPOINT_OWNER_TEST_RESET_PAIRS = JSON.stringify([{ ownerUserId: 'owner-1', creatorId: 'creator-1' }]);
  let updates = 0;
  let sourceMatches = true;
  const db = {
    user: { async findUnique() { return { id: 'owner-1' }; } },
    codexDeviceAuthorization: {
      async findFirst(args: any) {
        if (args.select?.creator) {
          assert.equal(args.where.sourceHash, hashCodexCredential('owner-reset:owner-1'));
          return { creator: { displayName: 'Test creator' } };
        }
        return { id: 'request-1', creatorId: 'creator-1', purpose: 'OWNER_RELATIONSHIP_RESET' };
      },
      async updateMany(args: any) {
        updates++;
        assert.equal(args.where.sourceHash, hashCodexCredential('owner-reset:owner-1'));
        assert.equal(args.where.consumedAt, null);
        return { count: sourceMatches ? 1 : 0 };
      },
    },
  };
  const input = { payload: 'A'.repeat(43), chat: { id: 987654321, type: 'private' }, from: { id: 987654321 } };
  const headers = { 'x-telegram-webhook-secret': 'test-webhook-secret' };
  try {
    await assert.rejects(approveCodexDeviceWithTelegram(headers, input, db as any));
    assert.deepEqual(await approveCodexDeviceWithTelegram(headers, { ...input, confirmation: 'OWNER_RELATIONSHIP_RESET_PREVIEW' }, db as any),
      { approved: false, creatorName: 'Test creator' });
    assert.equal(updates, 0);
    await assert.rejects(approveCodexDeviceWithTelegram({}, { ...input, confirmation: 'OWNER_RELATIONSHIP_RESET' }, db as any));
    assert.deepEqual(await approveCodexDeviceWithTelegram(headers, { ...input, confirmation: 'OWNER_RELATIONSHIP_RESET' }, db as any), { approved: true });
    sourceMatches = false;
    await assert.rejects(approveCodexDeviceWithTelegram(headers, { ...input, confirmation: 'OWNER_RELATIONSHIP_RESET' }, db as any));
    process.env.GPOINT_OWNER_TEST_RESET_PAIRS = '[]';
    await assert.rejects(approveCodexDeviceWithTelegram(headers, { ...input, confirmation: 'OWNER_RELATIONSHIP_RESET' }, db as any));
  } finally {
    for (const [key, value] of Object.entries({ TELEGRAM_WEBHOOK_SECRET: previous.webhook,
      GPOINT_CODEX_OWNER_USER_IDS: previous.owners, GPOINT_OWNER_TEST_RESET_PAIRS: previous.pairs })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
