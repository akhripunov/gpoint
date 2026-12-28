import { Controller, Get, Headers, NotFoundException, Param, Post, UnauthorizedException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { resolveSession } from './session.js';
import { singleAdminOwnerId } from './telegram-admin-report.js';

const db = new PrismaClient();

// This capability belongs to the single configured GPoint OWNER. It grants no
// general administration rights and fails closed if the configuration is ambiguous.
export function canRemovePosts(userId: string | null | undefined, configured: string | undefined): boolean {
  const owner = singleAdminOwnerId(configured);
  return !!userId && !!owner && userId === owner;
}

export async function lockPost(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "Post" WHERE "id" = ${id} FOR UPDATE`;
}

// The audit entry is the durable tombstone; importer edits cannot erase it.
// Call while holding the post row lock when deciding whether to publish.
export async function ownerRemovedPost(tx: Prisma.TransactionClient, id: string) {
  return !!await tx.moderationAction.findFirst({ where: {
    targetType: 'POST', targetId: id, action: 'OWNER_REMOVE',
  }, select: { id: true } });
}

function sessionUser(headers: Record<string, string | undefined>) {
  const authorization = headers.authorization;
  const id = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  return id ? resolveSession(id) : null;
}

@Controller('owner/post-removal')
export class OwnerPostRemovalController {
  @Get('access')
  access(@Headers() headers: Record<string, string | undefined>) {
    return { allowed: canRemovePosts(sessionUser(headers), process.env.GPOINT_CODEX_OWNER_USER_IDS) };
  }

  @Post(':id')
  async remove(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string) {
    const userId = sessionUser(headers);
    if (!canRemovePosts(userId, process.env.GPOINT_CODEX_OWNER_USER_IDS)) throw new UnauthorizedException();
    return db.$transaction(async tx => {
      await lockPost(tx, id);
      const post = await tx.post.findUnique({ where: { id }, select: { id: true, status: true, safetyClassification: true } });
      if (!post) throw new NotFoundException();
      if (await ownerRemovedPost(tx, id)) return { removed: true };
      await tx.post.update({ where: { id }, data: { status: 'HIDDEN', ingestStatus: 'ARCHIVED', publishedAt: null, moderationReason: 'Removed by owner' } });
      await tx.moderationAction.create({ data: { adminUserId: userId!, targetType: 'POST', targetId: id,
        action: 'OWNER_REMOVE', reason: 'Owner removed post from GPoint', previousStatus: post.status,
        previousSafetyClassification: post.safetyClassification } });
      return { removed: true };
    });
  }
}
