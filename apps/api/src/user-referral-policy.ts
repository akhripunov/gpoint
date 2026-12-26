import { productionMonetizationConfigured, productionEnforcementApproved, publicAccessStart } from './monetization-environment.js';
export const REFERRAL_CONTRACT = 'user-referral-v1';
export const DAY_SECONDS = 86400;
export const TRIAL_SECONDS = 3 * DAY_SECONDS;
export const REWARD_SECONDS = 3 * DAY_SECONDS;
export const MAX_FREE_SECONDS = 30 * DAY_SECONDS;
export const RETURN_SECONDS = DAY_SECONDS;

export function referralFlags(env: NodeJS.ProcessEnv = process.env) {
  let isolated = false;
  try {
    const url = new URL(env.DATABASE_URL ?? '');
    isolated = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && /(?:^|[_-])test(?:$|[_-])/i.test(url.pathname.slice(1));
  } catch { /* Missing or invalid database configuration fails closed. */ }
  const test = env.NODE_ENV === 'test' && env.GPOINT_REFERRAL_TEST_MODE === 'true' && isolated;
  const start = publicAccessStart(env);
  const production = productionMonetizationConfigured(env) && ['shadow','pilot','all'].includes(env.GPOINT_MONETIZATION_SCOPE ?? '') &&
    (env.GPOINT_MONETIZATION_SCOPE !== 'all' || (!!start && start <= new Date()));
  const scope = env.GPOINT_MONETIZATION_SCOPE;
  const flag = (name: string) => (test || (production && scope !== 'shadow')) && env[name] === 'true';
  return { available: flag('GPOINT_REFERRAL_AVAILABLE'), trial: flag('GPOINT_TRIAL_TRACKING'),
    attribution: flag('GPOINT_REFERRAL_ATTRIBUTION'), rewards: flag('GPOINT_REFERRAL_REWARDS'),
    enforcement: flag('GPOINT_AI_ACCESS_ENFORCEMENT') && (test || productionEnforcementApproved(env)) &&
      (scope !== 'all' || (flag('GPOINT_TRIAL_TRACKING') && !!publicAccessStart(env) && publicAccessStart(env)! <= new Date())) };
}

export function utcMonthStart(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export function settleAccess(input: { freeSeconds: number; referralSeconds: number; accountedAt: Date; subscriptionEndsAt: Date | null; intervalSeconds: number | null }, now: Date) {
  const end = now.getTime();
  const start = input.accountedAt.getTime();
  const paidUntil = input.subscriptionEndsAt?.getTime() ?? 0;
  const elapsed = Math.max(0, Math.floor((end - Math.max(start, paidUntil)) / 1000));
  const freeSeconds = Math.max(0, input.freeSeconds - elapsed);
  // Retain subsecond remainder across reads so frequent polling cannot extend access.
  const accountedAt = end < start ? input.accountedAt :
    new Date(Math.max(start, paidUntil > end ? end : paidUntil, start) + elapsed * 1000);
  // Spend trial time first, then referral time.
  const referralSeconds = Math.min(input.referralSeconds, freeSeconds);
  const subscriptionActive = paidUntil > end;
  const expiresAt = freeSeconds > 0 ? new Date(Math.max(end, paidUntil) + freeSeconds * 1000) : null;
  return { freeSeconds, referralSeconds, accountedAt, subscriptionActive, expiresAt,
    subscriptionExpiresAt: subscriptionActive ? input.subscriptionEndsAt : null, intervalSeconds: input.intervalSeconds };
}

export function canQualify(events: { completedAt: Date }[]) {
  if (events.length < 6) return false;
  const times = events.map(e => e.completedAt.getTime()).sort((a,b) => a-b);
  return times.slice(5).some(t => t - times[0] >= RETURN_SECONDS * 1000);
}
export function referralCodeFromStart(start?: string) {
  return start && /^ref_[A-Za-z0-9_-]{22}$/.test(start) ? start.slice(4) : null;
}
