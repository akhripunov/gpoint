export { pointsPolicyApproved } from './monetization-environment.js';

// One policy for API admission and the values returned to the existing UI.
export const POINTS_LIMITS = { free: 50, plus: 50, premium: 100 } as const;
export const POINTS_COSTS = { text: 1 } as const;
export type PointsTier = keyof typeof POINTS_LIMITS;

export function pointsWindow(now: Date) {
  const dayKey = now.toISOString().slice(0, 10);
  const resetsAt = new Date(Date.parse(dayKey + 'T00:00:00.000Z') + 86400000).toISOString();
  return { dayKey, resetsAt };
}
export function pointsRemaining(tier: PointsTier, spent: number, reserved: number) {
  return Math.max(0, POINTS_LIMITS[tier] - spent - reserved);
}
export type PointsCredit = { id: string; remaining: number; expiresAt: Date | null };
export type CreditAllocation = { id: string; amount: number };
// Consume expiring credits first after the daily allowance. Expired credits never fund a request.
export function allocatePoints(dailyAvailable: number, cost: number, credits: PointsCredit[], now: Date) {
  const daily = Math.min(Math.max(0, dailyAvailable), cost);
  let missing = cost - daily;
  const allocations: CreditAllocation[] = [];
  const ordered = credits.filter(c => c.remaining > 0 && (!c.expiresAt || c.expiresAt > now))
    .sort((a, b) => (a.expiresAt?.getTime() ?? Infinity) - (b.expiresAt?.getTime() ?? Infinity) || a.id.localeCompare(b.id));
  for (const credit of ordered) {
    if (!missing) break;
    const amount = Math.min(missing, credit.remaining);
    allocations.push({ id: credit.id, amount });
    missing -= amount;
  }
  return { daily, credits: allocations, missing };
}
