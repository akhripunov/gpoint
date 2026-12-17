// Preview only. Financial posting requires an approved activity measure and period close.
export function previewCreatorPool(stars: number, activity: Array<{ creatorId: string; weight: number }>, refunded = false) {
  if (!Number.isSafeInteger(stars) || stars < 0 || activity.some(a => !a.creatorId || !Number.isSafeInteger(a.weight) || a.weight <= 0) ||
      new Set(activity.map(a => a.creatorId)).size !== activity.length) throw new Error('INVALID_POOL_INPUT');
  const pool = refunded ? 0 : Number(BigInt(stars) * 2000n / 10000n);
  const total = activity.reduce((n, a) => n + BigInt(a.weight), 0n);
  if (!total) return { pool, allocations: [], unallocated: pool };
  const rows = activity.map(a => ({ creatorId: a.creatorId, amount: Number(BigInt(pool) * BigInt(a.weight) / total),
    remainder: BigInt(pool) * BigInt(a.weight) % total }));
  let left = pool - rows.reduce((n, a) => n + a.amount, 0);
  rows.sort((a,b) => a.remainder === b.remainder ? (a.creatorId < b.creatorId ? -1 : 1) : a.remainder > b.remainder ? -1 : 1);
  for (const row of rows) if (left > 0) { row.amount++; left--; }
  return { pool, allocations: rows.map(({ creatorId, amount }) => ({ creatorId, amount })), unallocated: 0 };
}
