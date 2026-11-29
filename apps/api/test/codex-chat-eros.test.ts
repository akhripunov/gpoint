import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { HttpException, UnauthorizedException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { hashCodexCredential } from '../src/codex-chat-auth.js';
import { approveCodexDeviceWithTelegram } from '../src/codex-chat.js';

const IDS = {
  owner: 'cowner_eros_test_1',
  creator: 'ccreator_eros_test_1',
  instance: '7f43ff08-7bf9-5647-9dc2-bb4a46f8edc1',
  session: '7f43ff08-7bf9-5647-9dc2-bb4a46f8edc2',
};

function withOwnedErosEnvironment<T>(run: () => Promise<T>) {
  const keys = [
    'NODE_ENV', 'EROS_ENABLED', 'EROS_DATA_MODE', 'GPOINT_CHAT_POLICY_TENANT_ID',
    'EROS_SERVICE_URL', 'EROS_JWT_SECRET',
    'AGATA_INTERNAL_API_TOKEN', 'GPOINT_CODEX_OWNER_USER_IDS', 'TELEGRAM_WEBHOOK_SECRET',
  ];
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  process.env.NODE_ENV = 'production';
  process.env.EROS_ENABLED = 'true';
  process.env.EROS_DATA_MODE = 'gpoint-owned';
  process.env.GPOINT_CHAT_POLICY_TENANT_ID = '30000000-0000-4000-8000-000000000003';
  process.env.EROS_JWT_SECRET = 'disposable-test-eros-jwt-secret-32-bytes';
  process.env.GPOINT_CODEX_OWNER_USER_IDS = IDS.owner;
  process.env.TELEGRAM_WEBHOOK_SECRET = 'disposable-test-webhook-secret';

  return run().finally(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function approvalStore(payload: string, telegramId: string, approvedCount: () => void, options: { consents?: unknown[]; ages?: unknown[] } = {}) {
  const tenantId = '30000000-0000-4000-8000-000000000003';
  const policy = {
    id: 'policy-1', sourceTenantId: tenantId, termsVersion: 'gpoint-terms-v1', privacyVersion: 'gpoint-privacy-v1', version: 1,
    status: 'active', effectiveFrom: new Date('2026-01-01T00:00:00Z'), effectiveTo: null,
    rules: { minimum_age: 18, ai_disclosure_required: true, self_attestation_allowed: false },
  };
  const consents = options.consents ?? [
    { id: 'chat', sourceTenantId: tenantId, purpose: 'chat_history', grantedAt: new Date(), revokedAt: null, policyVersion: 'consent-v1' },
    { id: 'memory', sourceTenantId: tenantId, purpose: 'long_term_memory', grantedAt: new Date(), revokedAt: null, policyVersion: 'consent-v1' },
    { id: 'terms', sourceTenantId: tenantId, purpose: 'terms_of_use', grantedAt: new Date(), revokedAt: null, policyVersion: policy.termsVersion },
    { id: 'privacy', sourceTenantId: tenantId, purpose: 'privacy_policy', grantedAt: new Date(), revokedAt: null, policyVersion: policy.privacyVersion },
  ];
  const ages = options.ages ?? [{
    id: 'age-1', sourceTenantId: tenantId, ageBand: 'adult', status: 'verified', method: 'document',
    verifiedAt: new Date(), assertedAt: null, expiresAt: null, version: 1,
  }];
  const receipts = [{ id: 'receipt-1', sourceTenantId: tenantId, policyProfileId: policy.id, policyVersion: policy.version, displayedAt: new Date(), memoryOptIn: true, memoryOptInAt: new Date() }];
  return {
    user: {
      findUnique: async (args: any) => {
        assert.equal(args.where.telegramUserId, BigInt(telegramId));
        return { id: IDS.owner };
      },
    },
    codexDeviceAuthorization: {
      findFirst: async (args: any) => {
        assert.equal(args.where.telegramChallengeHash, hashCodexCredential(payload));
        return { id: 'authorization-1', creatorId: IDS.creator, purpose: 'CONVERSATION' };
      },
      updateMany: async (args: any) => {
        assert.equal(args.where.id, 'authorization-1');
        assert.equal(args.where.telegramChallengeHash, hashCodexCredential(payload));
        assert.ok(args.where.expiresAt.gt instanceof Date);
        assert.equal(args.where.userId, null);
        assert.equal(args.where.consumedAt, null);
        approvedCount();
        return { count: 1 };
      },
    },
    creator: {
      findFirst: async (args: any) => {
        assert.equal(args.where.id, IDS.creator);
        assert.deepEqual(args.where.owners.some, { userId: IDS.owner });
        return { id: IDS.creator };
      },
    },
    erosRelationshipMapping: {
      findUnique: async (args: any) => {
        assert.deepEqual(args.where.userId_creatorId, { userId: IDS.owner, creatorId: IDS.creator });
        return { instanceId: IDS.instance };
      },
    },
    gpointChatPolicyProfile: { findMany: async () => [policy] },
    gpointChatConsent: { findMany: async () => consents },
    gpointAgeAssurance: { findMany: async () => ages },
    gpointAiDisclosureReceipt: { findMany: async () => receipts },
  } as unknown as PrismaClient;
}

async function startErosFixture(withHistory: boolean) {
  const paths: string[] = [];
  const server = createServer(async (request, response) => {
    paths.push(request.url ?? '');
    response.setHeader('content-type', 'application/json');
    if (request.url?.endsWith('/sessions')) {
      response.end(JSON.stringify({ sessions: [{
        session_id: IDS.session,
        instance_id: IDS.instance,
        channel: 'text',
        last_active_at: new Date().toISOString(),
      }] }));
      return;
    }
    if (request.url?.includes(`/history?limit=1`)) {
      const messages = withHistory ? [{
        id: 'existing-message', role: 'user', content: 'previous conversation',
        sent_at: new Date().toISOString(),
      }] : [];
      response.end(JSON.stringify({ messages, total: messages.length }));
      return;
    }
    response.statusCode = 404;
    response.end(JSON.stringify({ code: 'not_found' }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  process.env.EROS_SERVICE_URL = `http://127.0.0.1:${address.port}`;
  return {
    paths,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

test('Codex Telegram approval uses existing GPoint-owned Eros history when AGATA is disabled', async () => {
  const telegramId = String(Date.now() + 300_001);
  const payload = 'A'.repeat(43);
  let updates = 0;
  await withOwnedErosEnvironment(async () => {
    const eros = await startErosFixture(true);
    try {
      const result = await approveCodexDeviceWithTelegram(
        { 'x-telegram-webhook-secret': 'disposable-test-webhook-secret' },
        { payload, chat: { id: telegramId, type: 'private' }, from: { id: telegramId } },
        approvalStore(payload, telegramId, () => { updates += 1; }),
      );
      assert.deepEqual(result, { approved: true });
      assert.equal(updates, 1);
      assert.equal(eros.paths.length, 2);
      assert.ok(eros.paths.some((path) => path.endsWith('/sessions')));
      assert.ok(eros.paths.some((path) => path.includes(`/history?limit=1`)));
    } finally {
      await eros.close();
    }
  });
});

test('Codex Telegram approval refuses an Eros relationship without existing history', async () => {
  const telegramId = String(Date.now() + 300_002);
  const payload = 'B'.repeat(43);
  let updates = 0;
  await withOwnedErosEnvironment(async () => {
    const eros = await startErosFixture(false);
    try {
      await assert.rejects(
        approveCodexDeviceWithTelegram(
          { 'x-telegram-webhook-secret': 'disposable-test-webhook-secret' },
          { payload, chat: { id: telegramId, type: 'private' }, from: { id: telegramId } },
          approvalStore(payload, telegramId, () => { updates += 1; }),
        ),
        (error: unknown) => error instanceof UnauthorizedException,
      );
      assert.equal(updates, 0);
      assert.equal(eros.paths.length, 2);
    } finally {
      await eros.close();
    }
  });
});

test('Telegram OWNER approval can grant test-persona management without an existing persona or conversation', async () => {
  const telegramId = String(Date.now() + 300_005);
  const payload = 'M'.repeat(43);
  let updated = false;
  await withOwnedErosEnvironment(async () => {
    const db = {
      user: { findUnique: async () => ({ id: IDS.owner }) },
      codexDeviceAuthorization: {
        findFirst: async (args: any) => {
          assert.equal(args.where.telegramChallengeHash, hashCodexCredential(payload));
          return { id: 'management-authorization', creatorId: null, purpose: 'TEST_PERSONA_MANAGEMENT' };
        },
        updateMany: async (args: any) => {
          assert.equal(args.where.id, 'management-authorization');
          assert.equal(args.data.userId, IDS.owner);
          updated = true;
          return { count: 1 };
        },
      },
    } as unknown as PrismaClient;
    const result = await approveCodexDeviceWithTelegram(
      { 'x-telegram-webhook-secret': 'disposable-test-webhook-secret' },
      { payload, chat: { id: telegramId, type: 'private' }, from: { id: telegramId } },
      db,
    );
    assert.deepEqual(result, { approved: true });
    assert.equal(updated, true);
  });
});

test('Codex Telegram approval allows existing Eros history when age-eligible without extra chat consent records', async () => {
  const telegramId = String(Date.now() + 300_004);
  const payload = 'D'.repeat(43);
  let updates = 0;
  await withOwnedErosEnvironment(async () => {
    const eros = await startErosFixture(true);
    try {
      const result = await approveCodexDeviceWithTelegram(
        { 'x-telegram-webhook-secret': 'disposable-test-webhook-secret' },
        { payload, chat: { id: telegramId, type: 'private' }, from: { id: telegramId } },
        approvalStore(payload, telegramId, () => { updates += 1; }, { consents: [] }),
      );
      assert.deepEqual(result, { approved: true });
      assert.equal(updates, 1);
      assert.equal(eros.paths.length, 2);
    } finally {
      await eros.close();
    }
  });
});

test('Codex Telegram approval still refuses age-ineligible owners before reading Eros history', async () => {
  const telegramId = String(Date.now() + 300_005);
  const payload = 'E'.repeat(43);
  let updates = 0;
  await withOwnedErosEnvironment(async () => {
    const eros = await startErosFixture(true);
    try {
      await assert.rejects(
        approveCodexDeviceWithTelegram(
          { 'x-telegram-webhook-secret': 'disposable-test-webhook-secret' },
          { payload, chat: { id: telegramId, type: 'private' }, from: { id: telegramId } },
          approvalStore(payload, telegramId, () => { updates += 1; }, { ages: [] }),
        ),
        (error: unknown) => error instanceof UnauthorizedException,
      );
      assert.equal(updates, 0);
      assert.equal(eros.paths.length, 0, 'age eligibility is checked before reading Eros history');
    } finally {
      await eros.close();
    }
  });
});

test('Codex Telegram approval fails closed when Eros history is unavailable', async () => {
  const telegramId = String(Date.now() + 300_003);
  const payload = 'C'.repeat(43);
  let updates = 0;
  await withOwnedErosEnvironment(async () => {
    process.env.EROS_SERVICE_URL = 'http://127.0.0.1:1';
    await assert.rejects(
      approveCodexDeviceWithTelegram(
        { 'x-telegram-webhook-secret': 'disposable-test-webhook-secret' },
        { payload, chat: { id: telegramId, type: 'private' }, from: { id: telegramId } },
        approvalStore(payload, telegramId, () => { updates += 1; }),
      ),
      (error: unknown) => error instanceof HttpException
        && error.getStatus() === 503
        && (error.getResponse() as { code?: string }).code === 'EROS_UNAVAILABLE',
    );
    assert.equal(updates, 0);
  });
});

test('test management rejects ordinary or non-allowlisted credentials before creator lookup', async () => {
  const { isCodexTestManagementAllowed } = await import('../src/codex-test-persona.js');
  const previousOwner = process.env.GPOINT_CODEX_OWNER_USER_IDS;
  const previousTest = process.env.GPOINT_CODEX_TEST_CREATOR_IDS;
  process.env.GPOINT_CODEX_OWNER_USER_IDS = IDS.owner;
  process.env.GPOINT_CODEX_TEST_CREATOR_IDS = 'test_creator';
  let reads=0;
  const db={ creator: { findFirst: async (args: any) => { reads++; assert.deepEqual(args.where.profile,{status:'DRAFT',isTestPersona:true}); assert.deepEqual(args.where.owners.some,{userId:IDS.owner}); return {id:'test_creator'}; } } } as unknown as PrismaClient;
  try {
    assert.equal(await isCodexTestManagementAllowed(db, IDS.owner, IDS.creator), false);
    assert.equal(await isCodexTestManagementAllowed(db, 'other_user', 'test_creator'), false);
    assert.equal(reads, 0);
    assert.equal(await isCodexTestManagementAllowed(db, IDS.owner, 'test_creator'), true);
    assert.equal(reads, 1);
  } finally {
    if (previousOwner === undefined) delete process.env.GPOINT_CODEX_OWNER_USER_IDS; else process.env.GPOINT_CODEX_OWNER_USER_IDS=previousOwner;
    if (previousTest === undefined) delete process.env.GPOINT_CODEX_TEST_CREATOR_IDS; else process.env.GPOINT_CODEX_TEST_CREATOR_IDS=previousTest;
  }
});

test('test persona creation requires administrator and stores one hidden native card plus provisioning job', async () => {
  const { createCodexTestPersona } = await import('../src/codex-test-persona.js');
  const previous = process.env.GPOINT_CODEX_OWNER_USER_IDS;
  process.env.GPOINT_CODEX_OWNER_USER_IDS = IDS.owner;
  const card={spec:'eros-character',spec_version:'1.1',data:{name:'Aria',system_prompt:'Fictional test persona.'}};
  let administrator=false;
  let created=0;
  let jobs=0;
  const db: any = {
    userRole: { findUnique: async () => administrator ? {role:'ADMIN'} : null },
    creator: { findUnique: async () => null, create: async (args: any) => {
      assert.equal(args.data.profile.create.status,'DRAFT');
      assert.equal(args.data.profile.create.isTestPersona,true);
      assert.equal(JSON.parse(args.data.profile.create.personaGenomeJson).data.name,'Aria');
      assert.equal(args.data.owners.create.userId,IDS.owner);
      created++;
      return {id:'test_creator',slug:args.data.slug,displayName:args.data.displayName,profile:{status:'DRAFT',isTestPersona:true}};
    }},
    creatorProfile:{findUnique:async()=>({erosGenomeId:null})},
    erosGenomeProvisioningJob:{upsert:async(args:any)=>{assert.equal(args.where.creatorId,'test_creator');jobs++;}},
    $transaction:async(fn:any)=>fn(db)
  };
  try {
    await assert.rejects(createCodexTestPersona(db,IDS.owner,{displayName:'Aria',slug:'eros-test-a',card}), UnauthorizedException);
    assert.equal(created,0);
    administrator=true;
    await assert.rejects(createCodexTestPersona(db,'ordinary_owner',{displayName:'Aria',slug:'eros-test-a',card}), UnauthorizedException);
    await assert.rejects(createCodexTestPersona(db,IDS.owner,{displayName:'Aria',slug:'models-hub',card}));
    const result=await createCodexTestPersona(db,IDS.owner,{displayName:'Aria',slug:'eros-test-a',card});
    assert.equal(result.profile?.status,'DRAFT');
    assert.equal(created,1);
    assert.equal(jobs,1);
  } finally { if(previous===undefined) delete process.env.GPOINT_CODEX_OWNER_USER_IDS; else process.env.GPOINT_CODEX_OWNER_USER_IDS=previous; }
});

test('separately granted OWNER can create a hidden native Genome without an Admin role', async () => {
  const { createCodexTestPersona } = await import('../src/codex-test-persona.js');
  const previous = process.env.GPOINT_CODEX_OWNER_USER_IDS;
  process.env.GPOINT_CODEX_OWNER_USER_IDS = IDS.owner;
  const card={spec:'eros-character',spec_version:'1.1',data:{name:'Bea',system_prompt:'A distinct but fictional test identity.'}};
  let administratorLookups=0;
  const db: any = {
    userRole: { findUnique: async () => { administratorLookups++; return null; } },
    creator: { findUnique: async () => null, create: async (args: any) => {
      assert.equal(args.data.slug,'eros-test-bea');
      assert.equal(args.data.profile.create.status,'DRAFT');
      assert.equal(args.data.profile.create.isTestPersona,true);
      assert.deepEqual(JSON.parse(args.data.profile.create.personaGenomeJson),{spec:'eros-character',spec_version:'1.1',data:{name:'Bea',system_prompt:'A distinct but fictional test identity.',tip_personality:null,art_metadata:{}}});
      assert.equal(args.data.owners.create.userId,IDS.owner);
      return {id:'test_bea',slug:'eros-test-bea',displayName:'Bea',profile:{status:'DRAFT',isTestPersona:true}};
    }},
    creatorProfile:{findUnique:async()=>({erosGenomeId:null})},
    erosGenomeProvisioningJob:{upsert:async()=>{}},
    $transaction:async(fn:any)=>fn(db),
  };
  try {
    await assert.rejects(createCodexTestPersona(db,IDS.owner,{displayName:'Bea',slug:'eros-test-bea',card}),UnauthorizedException);
    const result=await createCodexTestPersona(db,IDS.owner,{displayName:'Bea',slug:'eros-test-bea',card},{managementGrant:true});
    assert.equal(result.profile?.status,'DRAFT');
    assert.equal(administratorLookups,1,'only the legacy Admin route checks the Admin role');
  } finally {
    if(previous===undefined) delete process.env.GPOINT_CODEX_OWNER_USER_IDS; else process.env.GPOINT_CODEX_OWNER_USER_IDS=previous;
  }
});

test('test-persona listing returns only the owner’s hidden DRAFT personas', async () => {
  const { listCodexTestPersonas } = await import('../src/codex-test-persona.js');
  const previous = process.env.GPOINT_CODEX_OWNER_USER_IDS;
  process.env.GPOINT_CODEX_OWNER_USER_IDS = IDS.owner;
  let query: any;
  const db = { creator: { findMany: async (args: any) => { query = args; return [{ id: 'test_a', profile: { status: 'DRAFT', isTestPersona: true } }]; } } } as unknown as PrismaClient;
  try {
    assert.deepEqual(await listCodexTestPersonas(db, IDS.owner), [{ id: 'test_a', profile: { status: 'DRAFT', isTestPersona: true } }]);
    assert.deepEqual(query.where, { profile: { status: 'DRAFT', isTestPersona: true }, owners: { some: { userId: IDS.owner } } });
    await assert.rejects(listCodexTestPersonas(db, 'other_owner'), UnauthorizedException);
  } finally {
    if(previous===undefined) delete process.env.GPOINT_CODEX_OWNER_USER_IDS; else process.env.GPOINT_CODEX_OWNER_USER_IDS=previous;
  }
});
