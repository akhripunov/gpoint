import { BadRequestException, Body, ForbiddenException, Controller, Delete, Get, Headers, NotFoundException, Param, Patch, Post, Query, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { connectedTelegramChannelAvatarUrls } from './telegram-channel-avatars.js';
import { resolveSession } from './session.js';
import { telegramMediaPost } from './telegram-publication-visibility.js';

const db = new PrismaClient();
function user(h: Record<string, string | undefined>) {
  const id = resolveSession(h.authorization?.replace(/^Bearer\s+/i, ''));
  if (!id) throw new UnauthorizedException();
  return id;
}
export function commentText(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw new BadRequestException('invalid comment');
  return value.trim();
}
const visiblePost = (id: string) => ({ id, status: 'PUBLISHED', creator: { profile: { status: 'APPROVED' } }, ...telegramMediaPost });
async function requirePost(id: string) {
  if (!await db.post.findFirst({ where: visiblePost(id), select: { id: true } })) throw new NotFoundException('post unavailable');
}
async function serialize(rows: Array<{id:string;userId:string;text:string;createdAt:Date}>, uid: string) {
  const users = await db.user.findMany({ where: { id: { in: rows.map(r => r.userId) } }, select: { id:true, publicDisplayName:true, firstName:true } });
  const names = new Map(users.map(u => [u.id, u.publicDisplayName || u.firstName || 'Member']));
  const owners = await db.creatorOwner.findMany({where:{userId:{in:users.map(u=>u.id)},role:'OWNER',creator:{profile:{status:'APPROVED'}}},select:{userId:true,creatorId:true}});
  const avatars = await connectedTelegramChannelAvatarUrls(owners.map(o=>o.creatorId), db);
  const avatarByUser = new Map(owners.map(o=>[o.userId,avatars.get(o.creatorId) ?? null]));
  return rows.map(r => ({ id:r.id, name:names.get(r.userId) ?? 'Member', avatarUrl:avatarByUser.get(r.userId) ?? null, text:r.text, createdAt:r.createdAt.toISOString(), canDelete:r.userId === uid }));
}
@Controller('feed')
export class PostCommentsController {
  @Get(':id/comments') async list(@Headers() h: Record<string,string|undefined>, @Param('id') id:string, @Query('cursor') cursor?:string) {
    const uid = user(h); await requirePost(id);
    if (cursor && !await db.postComment.findFirst({where:{id:cursor,postId:id},select:{id:true}})) throw new BadRequestException('invalid cursor');
    const rows = await db.postComment.findMany({ where:{ postId:id, status:'VISIBLE' }, orderBy:[{createdAt:'desc'},{id:'desc'}], take:21,
      ...(cursor ? { cursor:{id:cursor}, skip:1 } : {}) });
    const page = rows.slice(0,20);
    return { items:await serialize(page,uid), nextCursor:rows.length > 20 ? page.at(-1)!.id : null };
  }
  @Post(':id/comments') async create(@Headers() h: Record<string,string|undefined>, @Param('id') id:string, @Body() b:{text?:unknown}) {
    const uid = user(h); const text = commentText(b.text); await requirePost(id);
    // Serialize per-user writes to keep the rate limit effective under concurrent requests.
    const row = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${uid} FOR UPDATE`;
      const count = await tx.postComment.count({ where:{ userId:uid, createdAt:{ gte:new Date(Date.now()-60000) } } });
      if (count >= 10) throw new BadRequestException('comment rate limit');
      return tx.postComment.create({ data:{ postId:id, userId:uid, text } });
    });
    return (await serialize([row],uid))[0];
  }
  @Delete(':id/comments/:commentId') async remove(@Headers() h: Record<string,string|undefined>, @Param('id') id:string, @Param('commentId') commentId:string) {
    const uid=user(h);
    const result=await db.postComment.updateMany({where:{id:commentId,postId:id,userId:uid,status:'VISIBLE'},data:{status:'DELETED'}});
    if (!result.count) throw new NotFoundException('comment unavailable');
    return { deleted:true };
  }
  @Post(':id/report') async reportPost(@Headers() h:Record<string,string|undefined>, @Param('id') id:string, @Body() b:{reason?:unknown}) {
    const uid=user(h); await requirePost(id); return this.report(uid,'POST',id,b.reason);
  }
  @Post(':id/comments/:commentId/report') async reportComment(@Headers() h:Record<string,string|undefined>, @Param('id') id:string, @Param('commentId') commentId:string, @Body() b:{reason?:unknown}) {
    const uid=user(h); await requirePost(id);
    if (!await db.postComment.findFirst({where:{id:commentId,postId:id,status:'VISIBLE'}})) throw new NotFoundException();
    return this.report(uid,'COMMENT',commentId,b.reason);
  }
  private async admin(h: Record<string,string|undefined>) {
    const uid = user(h);
    if (!await db.userRole.findUnique({where:{userId_role:{userId:uid,role:'ADMIN'}}})) throw new ForbiddenException();
    return uid;
  }
  @Get('moderation/reports') async reports(@Headers() h:Record<string,string|undefined>) {
    await this.admin(h);
    return db.contentReport.findMany({where:{status:'PENDING'},orderBy:{createdAt:'asc'},take:100});
  }
  @Patch('moderation/reports/:reportId') async resolveReport(@Headers() h:Record<string,string|undefined>, @Param('reportId') id:string, @Body() b:{hide?:boolean}) {
    const adminId=await this.admin(h);
    return db.$transaction(async tx => {
      const report=await tx.contentReport.findUnique({where:{id}});
      if (!report || report.status !== 'PENDING') throw new NotFoundException();
      if (b.hide && report.targetType === 'COMMENT') await tx.postComment.updateMany({where:{id:report.targetId,status:'VISIBLE'},data:{status:'HIDDEN'}});
      if (b.hide && report.targetType === 'POST') await tx.post.updateMany({where:{id:report.targetId,status:'PUBLISHED'},data:{status:'HIDDEN'}});
      await tx.contentReport.update({where:{id},data:{status:b.hide?'ACTIONED':'DISMISSED'}});
      await tx.moderationAction.create({data:{adminUserId:adminId,targetType:report.targetType,targetId:report.targetId,action:b.hide?'HIDE':'DISMISS_REPORT',reason:report.reason}});
      return {resolved:true};
    });
  }
  private async report(reporterId:string,targetType:string,targetId:string,reason:unknown) {
    if (typeof reason !== 'string' || !['SPAM','SAFETY','PRIVACY','OTHER'].includes(reason)) throw new BadRequestException('invalid reason');
    await db.contentReport.upsert({where:{reporterId_targetType_targetId:{reporterId,targetType,targetId}},create:{reporterId,targetType,targetId,reason},update:{}});
    return { reported:true };
  }
}
