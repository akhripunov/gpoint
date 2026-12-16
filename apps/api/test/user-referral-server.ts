// Isolated test entrypoint. Never imported by the application.
import { PrismaClient } from '@prisma/client';
import { bootstrap } from '../src/main.js';
import { referralFlags } from '../src/user-referral-policy.js';
if (!referralFlags().enforcement) throw new Error('Isolated Stage B test configuration required');
const db = new PrismaClient();
await db.gpointChatPolicyProfile.upsert({
  where: { sourceTenantId_version: { sourceTenantId: process.env.GPOINT_CHAT_POLICY_TENANT_ID!, version: 1 } },
  update: {},
  create: { sourceTenantId: process.env.GPOINT_CHAT_POLICY_TENANT_ID!, version: 1, termsVersion: 'test-terms',
    privacyVersion: 'test-privacy', status: 'active', effectiveFrom: new Date('2020-01-01T00:00:00Z'),
    rules: { minimum_age: 18, ai_disclosure_required: true, self_attestation_allowed: true } },
});
await db.$disconnect();
await bootstrap();
