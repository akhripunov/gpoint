import { createHash } from 'node:crypto';

export function productionMonetizationConfigured(env: NodeJS.ProcessEnv = process.env) {
  return env.NODE_ENV === 'production' && env.GPOINT_MONETIZATION_ENV === 'production' &&
    Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_WEBHOOK_SECRET) &&
    env.GPOINT_TELEGRAM_STARS_TEST_MODE !== 'true' && env.GPOINT_PREMIUM_TEST_MODE !== 'true' &&
    env.GPOINT_REFERRAL_TEST_MODE !== 'true';
}

export function productionPilotAllowed(id: string, env: NodeJS.ProcessEnv = process.env) {
  if (!productionMonetizationConfigured(env) || !/^[1-9]\d*$/.test(id)) return false;
  const scope = env.GPOINT_MONETIZATION_SCOPE;
  if (scope === 'all') {
    const start = publicAccessStart(env);
    return env.GPOINT_MONETIZATION_ALL_APPROVED === 'true' && !!start && start <= new Date();
  }
  return scope === 'pilot' && (env.GPOINT_MONETIZATION_PILOT_IDS ?? '').split(',').map(s => s.trim()).includes(id);
}

// Temporary pricing is restricted to one explicitly configured, verified pilot owner.
export function paymentPilotOwner(id: string, env: NodeJS.ProcessEnv = process.env) {
  return env.GPOINT_PAYMENT_PILOT_PRICING === 'true' && env.GPOINT_MONETIZATION_SCOPE === 'pilot' &&
    id === env.GPOINT_PAYMENT_PILOT_OWNER_ID && productionPilotAllowed(id, env);
}

export function paymentPurchaseAllowed(id: string, env: NodeJS.ProcessEnv = process.env) {
  return productionPilotAllowed(id, env) &&
    (env.GPOINT_PAYMENT_PILOT_PRICING !== 'true' || paymentPilotOwner(id, env));
}

export function telegramIdentityFingerprint(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function pointsPolicyApproved(env: NodeJS.ProcessEnv = process.env) {
  const start = publicAccessStart(env);
  return productionMonetizationConfigured(env) && env.GPOINT_POINTS_ENFORCEMENT === 'true' &&
    env.GPOINT_MONETIZATION_SCOPE === 'all' && env.GPOINT_MONETIZATION_ALL_APPROVED === 'true' &&
    env.GPOINT_MONETIZATION_ENFORCEMENT_APPROVED === 'true' && env.GPOINT_TRIAL_TRACKING === 'true' &&
    env.GPOINT_PREMIUM_ENTITLEMENT === 'true' && env.GPOINT_PREMIUM_ENFORCEMENT === 'true' && !!start && start <= new Date();
}

// Enforcement requires an approved Points policy or the existing distributed admission budget.
export function productionEnforcementApproved(env: NodeJS.ProcessEnv = process.env) {
  if (env.GPOINT_MONETIZATION_SCOPE === 'all') return pointsPolicyApproved(env);
  const positive = (key: string) => /^[1-9]\d*$/.test(env[key] ?? '') && Number(env[key]) <= 1_000_000_000;
  return env.GPOINT_MONETIZATION_ENFORCEMENT_APPROVED === 'true' && env.GPOINT_AI_COST_CONTROL === 'true' &&
    Boolean(env.REDIS_URL) && (!env.GPOINT_AI_DAILY_REQUEST_LIMIT || positive('GPOINT_AI_DAILY_REQUEST_LIMIT')) && ['GPOINT_AI_DAILY_USER_BUDGET_MICROUSD',
      'GPOINT_AI_DAILY_GLOBAL_BUDGET_MICROUSD', 'GPOINT_AI_MAX_REQUEST_MICROUSD', 'GPOINT_AI_USER_CONCURRENCY'].every(positive);
}

// The public launch boundary distinguishes existing accounts from new trials.
// A missing or malformed boundary must never authorize public sales.
export function publicAccessStart(env: NodeJS.ProcessEnv = process.env): Date | null {
  const raw = env.GPOINT_PUBLIC_ACCESS_START_AT ?? '';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(raw)) return null;
  const date = new Date(raw);
  return Number.isFinite(date.getTime()) && date.toISOString() === raw ? date : null;
}
