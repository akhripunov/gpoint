/** Read-only shadow diagnostics. Never grants access or changes entitlements. */
export function monetizationShadowEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.GPOINT_MONETIZATION_SHADOW === 'true';
}

export function classifyShadowAccess(
  entitlement: { freeSeconds: number; accountedAt: Date; subscriptionEndsAt: Date | null } | null,
  now: Date,
): 'NO_RECORD' | 'PAID' | 'FREE' | 'EXPIRED' {
  if (!entitlement) return 'NO_RECORD';
  const time = now.getTime();
  const paidUntil = entitlement.subscriptionEndsAt?.getTime() ?? 0;
  if (paidUntil > time) return 'PAID';
  const elapsed = Math.max(0, Math.floor((time - Math.max(entitlement.accountedAt.getTime(), paidUntil)) / 1000));
  return entitlement.freeSeconds > elapsed ? 'FREE' : 'EXPIRED';
}

/** Shadow failures must never affect chat or create a trial for existing users. */
export async function observeMonetizationAccess(
  db: { userAccessEntitlement: { findUnique: (args: { where: { userId: string }; select: { freeSeconds: true; accountedAt: true; subscriptionEndsAt: true } }) => Promise<{ freeSeconds: number; accountedAt: Date; subscriptionEndsAt: Date | null } | null> } },
  userId: string,
  env: NodeJS.ProcessEnv = process.env,
  now = new Date(),
  report: (event: string) => void = event => console.info(event),
) {
  if (!monetizationShadowEnabled(env)) return;
  try {
    const row = await db.userAccessEntitlement.findUnique({ where: { userId }, select: { freeSeconds: true, accountedAt: true, subscriptionEndsAt: true } });
    report(JSON.stringify({ event: 'MONETIZATION_SHADOW_ACCESS', decision: classifyShadowAccess(row, now) }));
  } catch {
    report(JSON.stringify({ event: 'MONETIZATION_SHADOW_READ_FAILED' }));
  }
}
