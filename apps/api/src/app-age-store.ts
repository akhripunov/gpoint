import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';

// A separate scope keeps application entry independent of chat policy and Eros.
export const APP_AGE_SCOPE = 'gpoint-app-entry-age-v1';

export function eligibleAppAge(row: any, now = new Date()): boolean {
  const valid = (date: unknown) => date instanceof Date && Number.isFinite(date.getTime()) && date <= now;
  if (!row || row.ageBand !== 'adult' || (row.expiresAt != null && (!(row.expiresAt instanceof Date) || row.expiresAt <= now))) return false;
  return (row.status === 'verified' && valid(row.verifiedAt))
    || (row.sourceTenantId === APP_AGE_SCOPE && row.status === 'self_attested' && row.method === 'self_attested' && valid(row.assertedAt));
}

export async function appAgeState(store: any, userId: string, env: NodeJS.ProcessEnv = process.env) {
  const tenant = env.GPOINT_CHAT_POLICY_TENANT_ID;
  const scopes = [APP_AGE_SCOPE, ...(tenant && /^[0-9a-f-]{36}$/i.test(tenant) ? [tenant] : [])];
  const rows = await store.gpointAgeAssurance.findMany({ where: { userId, sourceTenantId: { in: scopes } }, orderBy: [{ version: 'desc' }, { id: 'desc' }] });
  const latest = scopes.map(scope => rows.find((r: any) => r.sourceTenantId === scope)).filter(Boolean);
  // A verified minor, rejection, or expired record must never be overridden by self-attestation.
  const denied = latest.some((r: any) => r.ageBand === 'minor' || r.status === 'rejected' || r.status === 'expired'
    || (r.expiresAt != null && r.expiresAt <= new Date()));
  const chatAge = latest.find((r: any) => r.sourceTenantId === tenant);
  let chatSelfAttested = false;
  if (!denied && chatAge?.status === 'self_attested' && chatAge.method === 'self_attested'
    && chatAge.ageBand === 'adult' && chatAge.assertedAt instanceof Date && chatAge.assertedAt <= new Date()) {
    const policies = await store.gpointChatPolicyProfile.findMany({ where: { sourceTenantId: tenant, status: 'active',
      effectiveFrom: { lte: new Date() }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: new Date() } }] }, orderBy: { version: 'desc' } });
    const current = policies[0];
    chatSelfAttested = !!current && policies.filter((p: any) => p.version === current.version)
      .every((p: any) => p.rules?.minimum_age === 18 && p.rules?.self_attestation_allowed === true);
  }
  const eligible = !denied && (latest.some((r: any) => eligibleAppAge(r)) || chatSelfAttested);
  const selected = eligible ? latest.find((r: any) => eligibleAppAge(r)) ?? chatAge : null;
  return { required: !eligible, eligible, status: selected?.status ?? (denied ? 'rejected' : 'pending'),
    method: selected?.method ?? 'unknown', assertedAt: selected?.assertedAt ?? null,
    expiresAt: selected?.expiresAt ?? null, selfAttestationAllowed: !denied };
}

export async function attestAppAge(store: PrismaClient, userId: string, confirmed: unknown) {
  if (confirmed !== true) throw new BadRequestException({ code: 'explicit_age_confirmation_required' });
  await store.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    const state = await appAgeState(tx, userId);
    if (state.eligible || !state.selfAttestationAllowed) return;
    const latest = await tx.gpointAgeAssurance.findFirst({ where: { userId }, orderBy: { version: 'desc' } });
    await tx.gpointAgeAssurance.create({ data: { id: randomUUID(), sourceTenantId: APP_AGE_SCOPE, userId,
      ageBand: 'adult', status: 'self_attested', method: 'self_attested', assertedAt: new Date(), version: (latest?.version ?? 0) + 1 } });
  });
  return appAgeState(store, userId);
}
