import { BadRequestException, Body, Controller, Get, Header, Headers, NotFoundException, Param, Post, StreamableFile, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { smartImportEnabled } from './smart-import-ai.js';
import { scheduleSmartImport, reconcileStagedMedia } from './smart-import-bull.js';
import { processSmartImport } from './smart-import-processor.js';
import { resolveSession } from './session.js';
import { isAdmin } from './security.js';
import { downloadImportMedia } from './smart-import-media.js';
import { importVersion } from './smart-import-queue.js';
import { cleanupTelegramStaging } from './telegram-media-cleanup.js';
const db = new PrismaClient();
export function startSmartImportScheduler() {
  const cleanup = () => {
    void cleanupTelegramStaging(db).catch(() => console.warn('TELEGRAM_STAGING_CLEANUP_UNAVAILABLE'));
    void reconcileStagedMedia(db).catch(() => console.warn('SMART_IMPORT_CLEANUP_UNAVAILABLE'));
  };
  cleanup(); const cleanupTimer = setInterval(cleanup, 3600_000); cleanupTimer.unref();
  if (!smartImportEnabled()) return;
  const run = () => void scheduleSmartImport(db).catch(() => console.warn('SMART_IMPORT_SCHEDULER_UNAVAILABLE'));
  run(); const timer = setInterval(run, 5000); timer.unref();
}
@Controller('internal/smart-import')
export class SmartImportController {
  private async admin(headers: Record<string, string | undefined>) {
    const user = resolveSession(headers.authorization?.replace(/^Bearer\s+/i, ''));
    if (!user || !isAdmin(['ADMIN']) || !await db.userRole.findUnique({ where: { userId_role: { userId: user, role: 'ADMIN' } } }))
      throw new UnauthorizedException();
    return user;
  }
  @Get('issues') async issues(@Headers() headers: Record<string, string | undefined>) {
    await this.admin(headers);
    return db.smartImportJob.findMany({ where: { state: 'REVIEW', archivedAt: null, reason: { not: 'local-preflight-required' } },
      select: { id: true, messageId: true, reason: true, usage: true }, orderBy: { createdAt: 'desc' }, take: 100 });
  }
  @Post('issues/:id/retry') async retry(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string) {
    const reviewer = await this.admin(headers);
    return db.$transaction(async tx => {
      const job = await tx.smartImportJob.findUnique({ where: { id } });
      if (!job || job.archivedAt || job.state !== 'REVIEW' || !['pilot-authorization-required','verified-adult-creator-required','processing-unavailable'].includes(job.reason ?? '')
        || (job.usage as any)?.attempted || !(job.payload as any)?.message_id)
        throw new BadRequestException('retry unavailable');
      const changed = await tx.smartImportJob.updateMany({ where: { id, state: 'REVIEW', archivedAt: null },
        data: { state: 'QUEUED', reason: null, nextAttemptAt: new Date() } });
      if (!changed.count) throw new BadRequestException('retry unavailable');
      await tx.moderationAction.create({ data: { adminUserId: reviewer, targetType: 'SMART_IMPORT', targetId: id, action: 'RETRY' } });
      return { status: 'QUEUED' };
    });
  }
  @Get('preflight') async list(@Headers() headers: Record<string, string | undefined>) {
    await this.admin(headers);
    const jobs = await db.smartImportJob.findMany({ where: { state: 'REVIEW', archivedAt: null, reason: 'local-preflight-required' }, orderBy: { createdAt: 'asc' }, take: 100 });
    return jobs.filter(j => (j.payload as any)?.message_id).map(j => ({ id: j.id, channelId: j.channelId, messageId: j.messageId,
      groupId: j.groupId, caption: (j.payload as any).caption ?? (j.payload as any).text ?? '', video: Boolean((j.payload as any).video), createdAt: j.createdAt }));
  }
  @Get('preflight/:id/media') @Header('Cache-Control', 'private, no-store') async preview(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string) {
    await this.admin(headers);
    const job = await db.smartImportJob.findUnique({ where: { id } });
    if (!job || job.archivedAt || job.state !== 'REVIEW' || job.reason !== 'local-preflight-required' || !((job.payload as any)?.message_id)) throw new NotFoundException();
    const message = job.payload as any;
    return new StreamableFile(await downloadImportMedia(message), { type: message.video ? 'video/mp4' : 'image/jpeg' });
  }
  @Post('preflight/:id/:action') async preflight(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string,
    @Param('action') action: string, @Body() body: { reason?: string; evidence?: Record<string, boolean> }) {
    const reviewer = await this.admin(headers);
    if (!['APPROVE','REJECT'].includes(action) || !body.reason?.trim()) throw new BadRequestException('decision and reason required');
    if (action === 'APPROVE' && !['rights','consent','age','privacy','fullMediaReviewed','aiProcessing'].every(k => body.evidence?.[k] === true))
      throw new BadRequestException('complete preflight evidence required');
    return db.$transaction(async tx => {
      const job = await tx.smartImportJob.findUnique({ where: { id } });
      if (!job || job.archivedAt || job.state !== 'REVIEW' || job.reason !== 'local-preflight-required' || importVersion(job.payload as any) !== job.version)
        throw new BadRequestException('preflight no longer available');
      const result = await tx.smartImportJob.updateMany({ where: { id, state: 'REVIEW', archivedAt: null, reason: 'local-preflight-required' },
        data: action === 'APPROVE' ? { result: { ...(job.result as object ?? {}), preflight: { reviewer, at: new Date().toISOString(), reason: body.reason!.trim(),
          rights: true, consent: true, age: true, privacy: true, fullMediaReviewed: true, aiProcessing: true } }, state: 'QUEUED', reason: null, nextAttemptAt: new Date() }
          : { state: 'SKIPPED', reason: 'preflight-rejected', payload: {}, result: { reviewer, at: new Date().toISOString() } } });
      if (!result.count) throw new BadRequestException('preflight already reviewed');
      await tx.moderationAction.create({ data: { adminUserId: reviewer, targetType: 'SMART_IMPORT', targetId: id, action, reason: body.reason!.trim() } });
      return { status: action === 'APPROVE' ? 'QUEUED' : 'SKIPPED' };
    });
  }
  @Post('process') async process(@Headers() headers: Record<string, string | undefined>, @Body() body: { id?: string }) {
    const secret = process.env.GPOINT_SMART_IMPORT_WORKER_SECRET;
    if (!smartImportEnabled() || !secret || headers['x-gpoint-import-secret'] !== secret || !body.id || !/^[a-zA-Z0-9_-]{1,100}$/.test(body.id)) throw new UnauthorizedException();
    return processSmartImport(body.id);
  }
}
