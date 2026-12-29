import { BadRequestException, Body, Controller, Get, Header, Headers, NotFoundException, Param, Post, StreamableFile, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { smartImportEnabled } from './smart-import-ai.js';
import { scheduleSmartImport, reconcileStagedMedia } from './smart-import-bull.js';
import { processSmartImport } from './smart-import-processor.js';
import { resolveSession } from './session.js';
import { isAdmin } from './security.js';
import { downloadImportMedia } from './smart-import-media.js';
import { eligibleMessage, importVersion } from './smart-import-queue.js';
import { contentPolicyV3 } from './content-policy/index.js';
import { canRetrySmartImportForPolicy, matchesStoredSmartImportVersion } from './smart-import-diagnostics.js';
import { cleanupTelegramStaging } from './telegram-media-cleanup.js';
import { runMe124Backfill } from './content-awareness-me124-backfill.js';
const db = new PrismaClient();
export function startSmartImportScheduler() {
  const cleanup = () => {
    void cleanupTelegramStaging(db).catch(() => console.warn('TELEGRAM_STAGING_CLEANUP_UNAVAILABLE'));
    void reconcileStagedMedia(db).catch(() => console.warn('SMART_IMPORT_CLEANUP_UNAVAILABLE'));
  };
  cleanup(); const cleanupTimer = setInterval(cleanup, 3600_000); cleanupTimer.unref();
  if (!smartImportEnabled()) return;
  void runMe124Backfill(db).catch(() => console.warn('ME124_BACKFILL_STOPPED_REVIEW_REQUIRED'));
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
      const initial = await tx.smartImportJob.findUnique({ where: { id } });
      if (!initial) throw new BadRequestException('retry unavailable');
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${initial.channelId + ':' + initial.chatId + ':' + (initial.groupId ?? initial.messageId)}))`;
      const job = await tx.smartImportJob.findUnique({ where: { id } });
      if (!job || job.archivedAt || job.state !== 'REVIEW' || !(job.payload as any)?.message_id)
        throw new BadRequestException('retry unavailable');
      let policyRetry = false;
      if (job.reason === 'analysis-uncertain') {
        const message = job.payload as any, usage = job.usage as any, result = job.result as any;
        const channel = await tx.telegramChannel.findUnique({ where: { id: job.channelId } });
        const latest = await tx.smartImportJob.findFirst({ where: { channelId: job.channelId, chatId: job.chatId, messageId: job.messageId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true } });
        const post = await tx.post.findFirst({ where: { telegramChannelId: job.channelId, telegramSourceChatId: job.chatId,
          telegramMessageId: job.messageId }, select: { id: true } });
        const event = typeof usage?.eventId === 'string'
          ? await tx.productEvent.findUnique({ where: { id: usage.eventId } }) : null;
        let sourceCurrent = false;
        try {
          sourceCurrent = Boolean(channel?.connectedAt && channel.telegramChatId === job.chatId
            && String(message.chat?.id) === job.chatId && message.message_id === job.messageId
            && result?.connectedAt === channel.connectedAt.toISOString()
            && matchesStoredSmartImportVersion(message, job.version) && eligibleMessage(message, channel));
        } catch { sourceCurrent = false; }
        policyRetry = canRetrySmartImportForPolicy({ jobId: id, state: job.state, reason: job.reason,
          archived: Boolean(job.archivedAt), grouped: job.groupId !== null, sourceCurrent, latest: latest?.id === id,
          postExists: Boolean(post), policyVersion: contentPolicyV3.promptVersion, usage, result, event });
        if (!policyRetry) throw new BadRequestException('policy retry unavailable');
      } else if (!['pilot-authorization-required','verified-adult-creator-required','processing-unavailable'].includes(job.reason ?? '')
        || (job.usage as any)?.attempted) {
        throw new BadRequestException('retry unavailable');
      }
      const result = job.result as any ?? {};
      const retries = Array.isArray(result.policyRetries) ? result.policyRetries : [];
      const changed = await tx.smartImportJob.updateMany({ where: { id, state: 'REVIEW', archivedAt: null },
        data: { state: 'QUEUED', reason: null, nextAttemptAt: new Date(),
          ...(policyRetry ? { usage: { ...(job.usage as object), attempted: false },
            result: { ...result, policyRetries: [...retries, { policyVersion: contentPolicyV3.promptVersion,
              previousEventId: (job.usage as any).eventId, at: new Date().toISOString() }] } } : {}) } });
      if (!changed.count) throw new BadRequestException('retry unavailable');
      await tx.moderationAction.create({ data: { adminUserId: reviewer, targetType: 'SMART_IMPORT', targetId: id, action: 'RETRY',
        ...(policyRetry ? { reason: 'Policy revision ' + contentPolicyV3.promptVersion } : {}) } });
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
