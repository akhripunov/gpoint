export const PLUS_PLAN = 'premium-monthly-v1'; // Historical Premium identifier remains valid.
export const PRO_PLAN = 'gpoint-pro-reserved-v1';
export const PREMIUM_PERIOD = 2592000;
export const subscriptionPlans = {
  [PLUS_PLAN]: { name: 'GPoint Plus', periodSeconds: PREMIUM_PERIOD, capabilities: ['ai-conversations'], limits: { periodSeconds: PREMIUM_PERIOD }, available: true },
  [PRO_PLAN]: { name: 'GPoint Pro', periodSeconds: PREMIUM_PERIOD, capabilities: [], limits: null, available: false },
} as const;
export const PLUS_REFERENCE_STARS = 240;
export function purchasablePlan(id: string) { return id === PLUS_PLAN; }
