import type { PrismaClient } from '@prisma/client';

/** Returns null when there is no authenticated viewer. Lookup failures propagate. */
export async function viewerOwnsCreator(
  db: Pick<PrismaClient, 'creatorOwner'>,
  viewerId: string | null,
  creatorId: string,
): Promise<boolean | null> {
  if (!viewerId) return null;
  const owner = await db.creatorOwner.findUnique({
    where: { creatorId_userId: { creatorId, userId: viewerId } },
    select: { id: true },
  });
  return Boolean(owner);
}
