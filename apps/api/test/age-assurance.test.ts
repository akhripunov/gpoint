import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, HttpException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { loadGpointAgeAssurance, recordGpointSelfAttestation } from '../src/gpoint-chat-store.js';
import { creatorPolicyUrls, withOptionalCreatorPolicyNotice } from '../src/creator-policy-notice.js';

const tenantId = '30000000-0000-4000-8000-000000000003';
const userId = '10000000-0000-4000-8000-000000000001';
const policy = {
  id: 'policy-1', sourceTenantId: tenantId, termsVersion: 'terms-v1', privacyVersion: 'privacy-v1',
  version: 1, status: 'active', effectiveFrom: new Date('2026-01-01T00:00:00.000Z'), effectiveTo: null,
  rules: { minimum_age: 18, adult_only_features: ['romantic'], ai_disclosure_required: true, self_attestation_allowed: true },
};

function syntheticPolicyDatabase() {
  const ages: Array<Record<string, unknown>> = [];
  const db = {
    ages,
    gpointChatPolicyProfile: { findMany: async () => [policy] },
    gpointChatConsent: { findMany: async () => [] },
    gpointAiDisclosureReceipt: { findMany: async () => [] },
    gpointAgeAssurance: {
      findMany: async () => ages,
      findFirst: async () => [...ages].sort((a, b) => Number(b.version) - Number(a.version))[0] ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => { ages.push(data); return data; },
    },
    $queryRaw: async () => {},
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  };
  return db as unknown as PrismaClient & { ages: Array<Record<string, unknown>> };
}

test('age assurance is GPoint-owned and persists an explicit 18+ attestation once', async () => {
  const previous = { enabled: process.env.EROS_ENABLED, tenant: process.env.GPOINT_CHAT_POLICY_TENANT_ID };
  process.env.EROS_ENABLED = 'true';
  process.env.GPOINT_CHAT_POLICY_TENANT_ID = tenantId;
  const db = syntheticPolicyDatabase();
  try {
    assert.deepEqual(await loadGpointAgeAssurance(db, userId), {
      required: true, eligible: false, status: 'pending', method: 'unknown', assertedAt: null,
      expiresAt: null, selfAttestationAllowed: true,
    });
    const accepted = await recordGpointSelfAttestation(db, userId, true);
    assert.equal(accepted.required, false);
    assert.equal(accepted.eligible, true);
    assert.equal(accepted.status, 'self_attested');
    assert.equal(db.ages.length, 1);
    assert.equal((await recordGpointSelfAttestation(db, userId, true)).required, false);
    assert.equal(db.ages.length, 1);
  } finally {
    if (previous.enabled === undefined) delete process.env.EROS_ENABLED; else process.env.EROS_ENABLED = previous.enabled;
    if (previous.tenant === undefined) delete process.env.GPOINT_CHAT_POLICY_TENANT_ID; else process.env.GPOINT_CHAT_POLICY_TENANT_ID = previous.tenant;
  }
});

test('age assurance rejects missing explicit confirmation without accessing persistence', async () => {
  const db = new Proxy({}, { get: () => { throw new Error('database should not be reached'); } }) as never;
  await assert.rejects(recordGpointSelfAttestation(db, userId, false), BadRequestException);
  await assert.rejects(recordGpointSelfAttestation(db, userId, undefined), BadRequestException);
});

test('production without published Creator Messages Terms or Privacy preserves existing and new age state', async () => {
  const productionLikeEnv = {
    GPOINT_CREATOR_MESSAGES_ENABLED: 'false',
    GPOINT_CHAT_POLICY_TENANT_ID: tenantId,
  } as NodeJS.ProcessEnv;
  assert.equal(creatorPolicyUrls(productionLikeEnv), null);
  const noPublishedPolicy = async () => {
    if (!creatorPolicyUrls(productionLikeEnv)) throw new HttpException({ code: 'GPOINT_TERMS_PRIVACY_UNAVAILABLE' }, 503);
    throw new Error('unreachable');
  };

  const existingUserAge = {
    required: false, eligible: true, status: 'verified', method: 'document',
    assertedAt: null, expiresAt: null, selfAttestationAllowed: true,
  };
  const newUserAge = {
    required: true, eligible: false, status: 'pending', method: 'unknown',
    assertedAt: null, expiresAt: null, selfAttestationAllowed: true,
  };
  assert.deepEqual(await withOptionalCreatorPolicyNotice('existing-user', existingUserAge, noPublishedPolicy), {
    ...existingUserAge, creatorPolicyNotice: null,
  });
  assert.deepEqual(await withOptionalCreatorPolicyNotice('new-user', newUserAge, noPublishedPolicy), {
    ...newUserAge, creatorPolicyNotice: null,
  });
  assert.equal(newUserAge.required, true, 'the missing Creator policy does not bypass 18+ confirmation');
});

test('published policy remains attached and unrelated policy failures remain fail-closed', async () => {
  const age = {
    required: false, eligible: true, status: 'verified', method: 'document',
    assertedAt: null, expiresAt: null, selfAttestationAllowed: true,
  };
  const notice = {
    accepted: false, termsAccepted: false, privacyAccepted: false, disclosureAccepted: false,
    termsVersion: 'terms-v1', privacyVersion: 'privacy-v1', disclosureVersion: 1,
    termsUrl: 'https://gpoint.example/terms', privacyUrl: 'https://gpoint.example/privacy',
  };
  assert.deepEqual(await withOptionalCreatorPolicyNotice('user', age, async () => notice), {
    ...age, creatorPolicyNotice: notice,
  });
  await assert.rejects(withOptionalCreatorPolicyNotice('user', age, async () => {
    throw new HttpException({ code: 'CHAT_POLICY_DATABASE_UNAVAILABLE' }, 503);
  }), (error: unknown) => error instanceof HttpException &&
    (error.getResponse() as { code?: string }).code === 'CHAT_POLICY_DATABASE_UNAVAILABLE');
});
