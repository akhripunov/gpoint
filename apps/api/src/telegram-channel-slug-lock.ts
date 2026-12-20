import type { Prisma } from '@prisma/client';

// PostgreSQL's advisory lock returns void, which Prisma cannot deserialize.
// Project a supported scalar while keeping the transaction-scoped lock.
export async function lockCreatorChannelSlug(tx: Prisma.TransactionClient, base: string) {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`creator-slug:${base}`}))`;
}
