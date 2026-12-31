import { indexContentAwarenessTick } from './content-awareness-voyage.js';
import { OwnerPostRemovalController } from './owner-post-removal.js';
import { CreatorReferralController, recoverCreatorReferrals } from './creator-referrals.js';
import { TelegramSupportController, startSupportRecovery } from './telegram-support.js';
import { PaymentHelpController } from './payment-help.js';
import { webVisiblePost } from './telegram-publication-visibility.js';
import { isWebSession, resolveSession } from './session.js';
import { appAgeState } from './app-age-store.js';
import { ShowcaseController } from './web-showcase.js';
import { AppAgeController, TelegramAppAgeController } from './app-age.js';
import { recoverRevenueIntents, revenueEnabled, closeRevenuePeriod } from './creator-revenue.js';
import { MonetizationMonitorController } from './monetization-monitor.js';
import { PremiumController, recoverPremiumPayments } from './premium-subscription.js';
import { UserReferralController, recoverReferralRewards } from './user-referral.js';
import { recoverPoints } from './points-recovery.js';
import { pointsPolicyApproved } from './points-policy.js';
import { Controller, Get, Module } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { startGiftReactionRecovery } from './gift-awareness.js';
import { initializePublicLaunch } from './public-launch.js';
import { referralFlags } from './user-referral-policy.js';
import { mediaOptimizationStatus } from './media-delivery.js';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';

@Controller('health') class HealthController { @Get('live') live() { return { status: 'ok' }; } @Get('ready') ready() { return { status: 'ok', imageOptimization: mediaOptimizationStatus(), imageSafety: { enabled: Boolean(process.env.GPOINT_SAFETY_URL) && (process.env.GPOINT_SAFETY_PROVIDER !== 'misskey-sensitive-detector' || process.env.GPOINT_MISSKEY_ENABLED === 'true'), failClosed: true }, search: { enabled: process.env.SEARCH_ENABLED === 'true', mode: process.env.SEARCH_ENABLED === 'true' ? 'meilisearch-derived' : 'deferred' }, notifications: { enabled: process.env.NOTIFICATIONS_PROVIDER === 'novu', mode: process.env.NOTIFICATIONS_PROVIDER === 'novu' ? 'external-provider' : 'deferred' } }; } }
import { ExploreController } from './explore.js';
import { AuthController, CreatorController, MeController, VipController } from './core-v2.js';
import { PersonalizedReelsController } from './reels-discovery.js';
import { CreatorPlatformController, AdminPlatformController } from './creator-platform.js';
import { CreatorImportedContentController } from './creator-imported-content.js';
import { CreatorEarningsController } from './creator-earnings.js';
import { MediaReadController } from './media-read.js';
import { DiscoveryHealthController, EngagementController, FollowingController } from './discovery.js';
import { PreferencesController } from './preferences.js';
import { TelegramIngestionController } from './telegram-ingestion.js';
import { TelegramAdminReportController } from './telegram-admin-report.js';
import { SmartImportController, startSmartImportScheduler } from './smart-import-controller.js';
import { TelegramChannelController, TelegramChannelVerificationController, TelegramConnectionController, startTelegramChannelMetadataSync } from './telegram-channel.js';
import { FeedController } from './feed.js';
import { PostCommentsController } from './post-comments.js';
import { SearchController } from './search.js';
import { DiagnosticsController } from './diagnostics.js';
import { AgeAssuranceController, MessagesController } from './messages.js';
import { CreatorMessagesController } from './creator-messages.js';
import { CodexChatController } from './codex-chat.js';
import { ErosWorkerGatewayController } from './eros-worker-gateway.js';
import { GpointWorkerGatewayController } from './gpoint-worker-gateway.js';
import { startErosGenomeProvisioning } from './eros-genome-provisioning.js';
import { TelegramStarsController } from './telegram-stars.js';
import { CreatorPayoutController } from './creator-payouts.js';
import { GiftsController } from './gifts.js';
import { MyAiTestChatController } from './my-ai-test-chat.js';
@Module({ controllers: [OwnerPostRemovalController, TelegramAdminReportController, TelegramSupportController, PaymentHelpController, CreatorReferralController, ShowcaseController, MonetizationMonitorController, PremiumController, UserReferralController, HealthController, CreatorPayoutController, GiftsController, TelegramStarsController, DiagnosticsController, SearchController, ExploreController, AuthController, MeController, CreatorController, PersonalizedReelsController, VipController, CreatorPlatformController, CreatorImportedContentController, CreatorEarningsController, CreatorMessagesController, MyAiTestChatController, AdminPlatformController, MediaReadController, EngagementController, FollowingController, DiscoveryHealthController, PreferencesController, SmartImportController, TelegramIngestionController, TelegramChannelController, TelegramChannelVerificationController, TelegramConnectionController, FeedController, PostCommentsController, MessagesController, AgeAssuranceController, AppAgeController, TelegramAppAgeController, GpointWorkerGatewayController, CodexChatController, ErosWorkerGatewayController] }) class AppModule {}
export async function bootstrap(options: { isolatedMonetizationTest?: boolean } = {}) {
  // Log only rollout switches. Never emit credentials, account IDs or prices.
  const switches = ['GPOINT_MONETIZATION_SHADOW', 'GPOINT_PREMIUM_PURCHASE', 'GPOINT_PREMIUM_ENTITLEMENT',
    'GPOINT_PREMIUM_ENFORCEMENT', 'GPOINT_REFERRAL_AVAILABLE', 'GPOINT_REFERRAL_ATTRIBUTION',
    'GPOINT_REFERRAL_REWARDS', 'GPOINT_AI_ACCESS_ENFORCEMENT', 'GPOINT_AI_COST_CONTROL'];
  console.info(JSON.stringify({ event: 'MONETIZATION_CONFIGURATION', flags: Object.fromEntries(switches.map(key => [key, process.env[key] === 'true'])) }));
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter()); app.enableCors({ origin: process.env.MINIAPP_ORIGIN?.split(',') ?? true, methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS'] });
  let serving = false;
  const cleanup: Array<() => Promise<void> | void> = [];
  app.getHttpAdapter().getInstance().addHook('onRequest', async (_req: any, reply: any) => {
    if (!serving) return reply.code(503).send({ message: 'Starting' });
  });
  app.getHttpAdapter().getInstance().addHook('onClose', async () => {
    for (const close of cleanup) await close();
  });
  const stopSupportRecovery = startSupportRecovery();
  cleanup.push(() => stopSupportRecovery());
  const webDb = new PrismaClient();
  app.getHttpAdapter().getInstance().addHook('onRequest', async (req: any, reply: any) => {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
    if (!isWebSession(token)) return;
    const path = (req.url as string).split('?')[0];
    const method = req.method;
    const allowed = (method === 'GET' && (/^\/showcase\/(data|comments\/[a-zA-Z0-9_-]+)$/.test(path) || path === '/app-age/state'))
      || (method === 'POST' && path === '/app-age/self-attest')
      || (['POST','DELETE'].includes(method) && /^\/creators\/[a-zA-Z0-9_-]+\/follow$/.test(path))
      || (['POST','DELETE'].includes(method) && /^\/feed\/[a-zA-Z0-9_-]+\/like$/.test(path))
      || (method === 'POST' && /^\/feed\/[a-zA-Z0-9_-]+\/comments$/.test(path))
      || (method === 'DELETE' && /^\/feed\/[a-zA-Z0-9_-]+\/comments\/[a-zA-Z0-9_-]+$/.test(path))
      || (method === 'POST' && /^\/feed\/[a-zA-Z0-9_-]+\/(?:report|comments\/[a-zA-Z0-9_-]+\/report)$/.test(path));
    if (!allowed) return reply.code(403).send({message:'Web session scope denied'});
    if (path.startsWith('/creators/')) {
      const age = await appAgeState(webDb, resolveSession(token)!);
      if (age.required) return reply.code(403).send({code:'AGE_ASSURANCE_REQUIRED'});
      const creatorId = path.split('/')[2];
      if (!await webDb.creator.findFirst({where:{id:creatorId,profile:{status:'APPROVED',isTestPersona:false}},select:{id:true}}))
        return reply.code(404).send({message:'Creator unavailable'});
    }
    if (path.startsWith('/feed/')) {
      const age = await appAgeState(webDb, resolveSession(token)!);
      if (age.required) return reply.code(403).send({code:'AGE_ASSURANCE_REQUIRED'});
      const id = path.split('/')[2];
      if (!await webDb.post.findFirst({where:{id,status:'PUBLISHED',creator:{profile:{status:'APPROVED',isTestPersona:false}},...webVisiblePost},select:{id:true}}))
        return reply.code(404).send({message:'Post unavailable'});
    }
  });
  cleanup.push(() => webDb.$disconnect());
  await app.listen({ port: Number(process.env.API_PORT ?? 3000), host: process.env.API_HOST ?? '0.0.0.0' });
  const launchDb = new PrismaClient();
  try { await initializePublicLaunch(launchDb); }
  catch (error) { await app.close(); throw error; }
  finally { await launchDb.$disconnect(); }
  {
    const db = new PrismaClient();
    const recover = () => void recoverCreatorReferrals(db).catch(() => console.warn('CREATOR_REFERRAL_RECOVERY_FAILED'));
    recover();
    const timer = setInterval(recover, 60_000); timer.unref();
    cleanup.push(async () => { clearInterval(timer); await db.$disconnect(); });
  }
  if (pointsPolicyApproved()) {
    const db = new PrismaClient();
    const recover = () => void recoverPoints(db).catch(() => console.warn('POINTS_RECOVERY_FAILED'));
    recover();
    const timer = setInterval(recover, 60_000); timer.unref();
    cleanup.push(async () => { clearInterval(timer); await db.$disconnect(); });
  }
  if (referralFlags().rewards) {
    const db = new PrismaClient();
    const recover = () => void recoverReferralRewards(db).catch(() => console.warn(JSON.stringify({ event: 'REFERRAL_RECOVERY_FAILED' })));
    recover();
    const timer = setInterval(recover, 60_000);
    timer.unref();
    app.enableShutdownHooks();
    cleanup.push(async () => { clearInterval(timer); await db.$disconnect(); });
  }
  if (revenueEnabled()) {
    const db = new PrismaClient();
    const recover = async () => {
      await recoverRevenueIntents(db);
      const { revenueStart } = await import('./creator-revenue.js');
      const periods = await db.premiumSubscriptionPeriod.findMany({ where: { ...(process.env.GPOINT_MONETIZATION_ENV === 'production' ? { subscription: { authorizationEnvironment: 'production' } } : {}), startsAt: { gte: revenueStart()! }, endsAt: { lte: new Date() }, refundedAt: null,
        events: { some: { kind: 'RECEIPT' }, none: { kind: 'CLOSE' } } }, take: 100 });
      for (const p of periods) await closeRevenuePeriod(db, p.id).catch(() => console.warn('CREATOR_REVENUE_CLOSE_PENDING'));
    };
    const run = () => void recover().catch(() => console.warn('CREATOR_REVENUE_RECOVERY_FAILED'));
    run(); const timer = setInterval(run, 60_000); timer.unref();
    cleanup.push(async () => { clearInterval(timer); await db.$disconnect(); });
  }
  {
    const db = new PrismaClient();
    const recover = () => void recoverPremiumPayments(db).catch(() => console.warn('PREMIUM_RECOVERY_FAILED'));
    recover();
    const timer = setInterval(recover, 60_000);
    timer.unref();
    cleanup.push(async () => { clearInterval(timer); await db.$disconnect(); });
  }
  if (!options.isolatedMonetizationTest && process.env.GPOINT_CONTENT_VOYAGE_ENABLED === 'true') {
    const db = new PrismaClient();
    let running = false;
    const run = () => {
      if (running) return;
      running = true;
      void indexContentAwarenessTick(db).catch(() => console.warn('CONTENT_EMBEDDING_INDEX_FAILED'))
        .finally(() => { running = false; });
    };
    run();
    const timer = setInterval(run, 60_000); timer.unref();
    cleanup.push(async () => { clearInterval(timer); await db.$disconnect(); });
  }
  if (!options.isolatedMonetizationTest) {
    const db = new PrismaClient();
    const stop = startGiftReactionRecovery(db);
    cleanup.push(async () => { stop(); await db.$disconnect(); });
  }
  serving = true;
  if (!options.isolatedMonetizationTest) { startErosGenomeProvisioning(); startTelegramChannelMetadataSync(); startSmartImportScheduler(); }
  return app; }
if (process.env.NODE_ENV !== 'test') bootstrap();

// OWNER-requested migration smoke: force this candidate's Core image through Build and Kamal.
