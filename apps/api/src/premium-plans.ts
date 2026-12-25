export const PLUS_PLAN = 'premium-monthly-v1';
export const PREMIUM_TIER_PLAN = 'gpoint-premium-monthly-v1';
export const PRO_PLAN = 'gpoint-pro-reserved-v1';
export const PREMIUM_PERIOD = 2592000;
// Upper bound for the approved commercial Plus price; activation remains separately gated.
export const PLUS_REFERENCE_STARS = 499;
export const PREMIUM_TIER_STARS = 999;
export const PRO_REFERENCE_STARS = 720;
export const subscriptionPlans = {
  [PLUS_PLAN]: { name: 'GPoint Plus', periodSeconds: PREMIUM_PERIOD, capabilities: ['ai-conversations'], available: true },
  [PREMIUM_TIER_PLAN]: { name: 'GPoint Premium', periodSeconds: PREMIUM_PERIOD, capabilities: ['ai-conversations'], available: true },
  [PRO_PLAN]: { name: 'GPoint Pro', periodSeconds: PREMIUM_PERIOD, capabilities: ['ai-conversations'], available: true },
} as const;
export type PremiumPlan = keyof typeof subscriptionPlans;
export function purchasablePlan(id: string): id is PremiumPlan {
  return Object.prototype.hasOwnProperty.call(subscriptionPlans, id);
}
// Prices are explicitly configured. Reference values are ceilings, never defaults.
export function planPrice(id: string, env: NodeJS.ProcessEnv = process.env): number | null {
  if (!purchasablePlan(id)) return null;
  if (id === PREMIUM_TIER_PLAN) return PREMIUM_TIER_STARS;
  const raw = id === PLUS_PLAN ? env.GPOINT_PREMIUM_PRICE_STARS : env.GPOINT_PRO_PRICE_STARS;
  const max = id === PLUS_PLAN ? PLUS_REFERENCE_STARS : PRO_REFERENCE_STARS;
  if (!raw || !/^[1-9]\d{0,4}$/.test(raw)) return null;
  const price = Number(raw);
  return price <= (env.NODE_ENV === 'production' ? max : 10000) ? price : null;
}
