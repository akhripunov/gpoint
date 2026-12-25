// Each distinct creator receives an equal share of this paid period's pool.
export function distributeRevenue(received: bigint, creatorIds: readonly string[]) {
  if (received < 0n || creatorIds.some(id => !id)) throw new Error('INVALID_REVENUE');
  const ids = [...new Set(creatorIds)].sort();
  if (!ids.length) return { platform: received, pool: 0n, unallocated: 0n, creators: [] as { creatorId: string; amount: bigint }[] };
  const pool = received / 5n, count = BigInt(ids.length);
  const share = pool / count, remainder = pool % count;
  const creators = ids.map((creatorId, index) => ({ creatorId, amount: share + (BigInt(index) < remainder ? 1n : 0n) }));
  return { platform: received - pool, pool, unallocated: 0n, creators };
}

// Whole-Star preview of the same policy. Posting uses nanostars.
export function previewCreatorPool(stars: number, creatorIds: readonly string[], refunded = false) {
  if (!Number.isSafeInteger(stars) || stars < 0) throw new Error('INVALID_POOL_INPUT');
  const split = distributeRevenue(refunded ? 0n : BigInt(stars), creatorIds);
  return { pool: Number(split.pool), allocations: split.creators.map(c => ({ creatorId: c.creatorId, amount: Number(c.amount) })),
    unallocated: Number(split.unallocated) };
}
