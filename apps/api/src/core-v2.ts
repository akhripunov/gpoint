import { creatorReferralEnvironment } from './creator-referrals.js';
import { isWebSession } from './session.js';
import { miniAppMediaUrl, viewerPostVisibility } from './telegram-publication-visibility.js';
import { viewerOwnsCreator as checkViewerOwnsCreator } from './creator-profile-ownership.js';
import { createWebSession } from './session.js';
import { verifyTelegramWebLogin } from './telegram-web-login.js';
import { localizedPostCaption, contentLanguage } from './post-localization.js';
import { SUPPORTED_APP_LANGUAGES, type AppLanguage } from '../../../packages/contracts/src/index.js';
import { productionMonetizationConfigured, telegramIdentityFingerprint } from './monetization-environment.js';
import { createVerifiedTelegramProductionSession } from './session.js';
import { referralFlags } from './user-referral-policy.js';
import { registerVerifiedTelegram } from './user-referral.js';
import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Header, Headers, HttpException, NotFoundException, Param, Patch, Post, Query, Req, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { validateTelegramInitData } from './telegram-init-data.js';
import { createSession, createVerifiedTelegramTestSession, resolveSession, resolveVerifiedTelegramTestSession } from './session.js';
import { browserDevAuthAllowed } from './auth.js';
import { validateApprovedVipUrl } from './security.js';
import { diversifyCandidates } from './discovery-ranking.js';
import { notificationProvider } from './notifications.js';
import { connectedTelegramChannelAvatarUrls } from './telegram-channel-avatars.js';
import { ensurePublicIdentity, IdentityValidationError, isIdentityUniqueViolation, normalizeDisplayName, normalizePublicUsername } from './user-identity.js';
import { FixedWindowRateLimiter } from './rate-limit.js';
import { parseTelegramStarsActivityLimit, telegramStarsActivityPage, telegramStarsTestMode, telegramStarsTestUserAllowed } from './telegram-stars.js';
const prisma=new PrismaClient();
const isWebViewer = (authorization?: string) => isWebSession(authorization?.replace(/^Bearer\s+/i, ''));
const identityEditLimiter = new FixedWindowRateLimiter(5, 15 * 60_000);
const eventSelect = () => true;
function userId(headers:Record<string,string|undefined>):string { const id=resolveSession(headers.authorization?.replace(/^Bearer\s+/i,'')); if(!id)throw new UnauthorizedException(); return id; }
export async function publicCreator(c:any){const profile=c.profile;const ids=[profile?.avatarMediaId,profile?.coverMediaId].filter(Boolean);const assets=ids.length?await prisma.mediaAsset.findMany({where:{id:{in:ids},creatorId:c.id,status:'READY',kind:'IMAGE'}}):[];const byId=new Map(assets.map(a=>[a.id,a]));const read=(id:string|undefined)=>id&&byId.has(id)?`/media/assets/${encodeURIComponent(id)}`:null;const offer=c.vipOffers?.[0];const channel=c.telegramChannel;return {id:c.id,slug:c.slug,displayName:c.displayName,bio:c.profile?.bio??null,avatarUrl:read(profile?.avatarMediaId),coverUrl:read(profile?.coverMediaId),verified:false,vipPriceStars:offer?.priceStars??null,telegramTitle:channel?.status==='CONNECTED'?channel.title??null:null,telegramUsername:channel?.status==='CONNECTED'?channel.username??null:null,telegramDescription:channel?.status==='CONNECTED'?channel.description??null:null,vipOffer:offer?{id:offer.id,title:offer.title,description:offer.description,priceStars:offer.priceStars,billingLabel:offer.billingLabel}:undefined};}
async function dtoPost(p:any, language = 'en', authenticated = false){return {id:p.id,type:p.type,likesCount:p._count?.likes ?? 0,commentsCount:p._count?.comments ?? 0,likedByMe:Boolean(p.likes?.length),caption:localizedPostCaption(p, language),publishedAt:p.publishedAt?.toISOString()??null,media:(p.media??[]).map((m:any)=>({id:m.media.id,kind:m.media.kind,mimeType:m.media.mimeType,width:m.media.width??null,height:m.media.height??null,durationMs:m.media.durationMs??null,readUrl:miniAppMediaUrl(m.media.id, p.source, authenticated)}))};}
@Controller('auth')
export class AuthController {
  @Post('browser')
  async browser(@Headers() h: Record<string, string | undefined>, @Body() body: { testKey?: string }) {
    if (!browserDevAuthAllowed(process.env.NODE_ENV, process.env.DEV_BROWSER_AUTH, h.host, h.origin)) throw new UnauthorizedException('Local browser auth is unavailable');
    const key = body?.testKey?.replace(/[^0-9]/g, '');
    const telegramUserId = key ? -(900000001n + BigInt(key)) : -900000001n;
    const username = key ? `dev-browser-user-${key}` : 'dev-browser-user';
    const user = await prisma.user.upsert({
      where: { telegramUserId },
      update: { lastSeenAt: new Date(), telegramUsername: username },
      create: { telegramUserId, firstName: 'Local Dev', telegramUsername: username, lastSeenAt: new Date() },
    });
    await prisma.userRole.upsert({ where: { userId_role: { userId: user.id, role: 'ADMIN' } }, update: {}, create: { userId: user.id, role: 'ADMIN' } }).catch(() => undefined);
    await ensurePublicIdentity(prisma, user.id);
    return { accessToken: createSession(user.id) };
  }

  @Post('telegram-web')
  async web(@Body() body: unknown) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    // Test-bot identities must never authorize the public website.
    if (!token || telegramStarsTestMode() || process.env.GPOINT_WEB_TELEGRAM_LOGIN_ENABLED !== 'true') throw new UnauthorizedException('Web login unavailable');
    let raw: Record<string,string>;
    try { raw = verifyTelegramWebLogin(body, token); } catch { throw new UnauthorizedException('Invalid Telegram login'); }
    const flags = referralFlags();
    const user = !flags.trial && !flags.attribution ? await prisma.user.upsert({
      where: { telegramUserId: BigInt(raw.id) },
      update: { telegramUsername: raw.username, lastSeenAt: new Date() },
      create: { telegramUserId: BigInt(raw.id), telegramUsername: raw.username, firstName: raw.first_name, lastName: raw.last_name, lastSeenAt: new Date() }
    }) : await registerVerifiedTelegram(prisma, { id: Number(raw.id), username: raw.username, first_name: raw.first_name, last_name: raw.last_name });
    await ensurePublicIdentity(prisma, user.id);
    return { accessToken: createWebSession(user.id) };
  }

  @Post('telegram')
  async auth(@Headers() h: Record<string, string | undefined>, @Body() body: { initData?: string; devTelegramUserId?: string }) {
    const bootstrap = (h['x-gpoint-telegram-bootstrap'] ?? '').slice(0, 160);
    console.info('[GPoint] Telegram auth received', { initDataPresent: Boolean(body?.initData), bootstrap: bootstrap || null });
    if (!body?.initData) throw new BadRequestException('initData required');
    const testMode = telegramStarsTestMode();
    const token = testMode ? process.env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN : process.env.TELEGRAM_BOT_TOKEN;
    if (testMode && !token) throw new UnauthorizedException('Telegram test authentication is unavailable');
    if (!token) {
      if (process.env.NODE_ENV === 'production' || process.env.DEV_AUTH_MODE !== 'true') throw new UnauthorizedException('Telegram auth is not configured');
      const telegramUserId = BigInt(body.devTelegramUserId ?? process.env.DEV_AUTH_TELEGRAM_ID ?? '999999999');
      const user = await prisma.user.upsert({
        where: { telegramUserId },
        update: { lastSeenAt: new Date() },
        create: { telegramUserId, firstName: 'Development user', telegramUsername: 'dev_fixture' },
      });
      if (process.env.DEV_AUTH_ROLE) await prisma.userRole.upsert({ where: { userId_role: { userId: user.id, role: process.env.DEV_AUTH_ROLE } }, create: { userId: user.id, role: process.env.DEV_AUTH_ROLE }, update: {} });
      await ensurePublicIdentity(prisma, user.id);
      return { accessToken: createSession(user.id) };
    }
    let values: Record<string, string>;
    try { values = validateTelegramInitData(body.initData, token); }
    catch (error) {
      console.warn('[GPoint] Telegram auth rejected', { reason: error instanceof Error ? error.message : 'UNKNOWN' });
      throw new UnauthorizedException('Invalid Telegram initData');
    }
    const raw = JSON.parse(values.user ?? '{}');
    if (testMode && (!Number.isSafeInteger(raw.id) || !telegramStarsTestUserAllowed(String(raw.id)))) throw new UnauthorizedException('Telegram test account unavailable');
    if (!Number.isSafeInteger(raw.id) || raw.id <= 0) throw new UnauthorizedException('Invalid Telegram identity');
    const flags = referralFlags();
    const user = !flags.trial && !flags.attribution && !creatorReferralEnvironment() ? await prisma.user.upsert({
      where: { telegramUserId: BigInt(raw.id) },
      update: { telegramUsername: raw.username, languageCode: raw.language_code, lastSeenAt: new Date() },
      create: { telegramUserId: BigInt(raw.id), telegramUsername: raw.username, firstName: raw.first_name, lastName: raw.last_name, languageCode: raw.language_code, isPremium: raw.is_premium, lastSeenAt: new Date() },
    }) : await registerVerifiedTelegram(prisma, raw, values.start_param);
    await ensurePublicIdentity(prisma, user.id);
    console.info('[GPoint] Telegram auth verified');
    return { accessToken: testMode ? createVerifiedTelegramTestSession(user.id) : productionMonetizationConfigured() ? createVerifiedTelegramProductionSession(user.id, telegramIdentityFingerprint(token)) : createSession(user.id) };
  }
}
@Controller('me')
export class MeController {
  @Get()
  async me(@Headers() h: Record<string, string | undefined>) {
    const id = userId(h);
    const user = await prisma.user.findUnique({ where: { id }, select: { id: true, languageCode: true, appLanguage: true, owners: { select: { id: true } } } });
    if (!user) throw new UnauthorizedException();
    const identity = await ensurePublicIdentity(prisma, id);
    return { id, ...identity, languageCode: user.languageCode, appLanguage: user.appLanguage, creatorOwnershipState: user.owners.length ? 'OWNER' : 'NONE' };
  }

  @Get('stars/transactions')
  async starsTransactions(@Headers() h: Record<string, string | undefined>, @Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    const id = userId(h);
    const verified = telegramStarsTestMode() && resolveVerifiedTelegramTestSession(h.authorization?.replace(/^Bearer\s+/i, '')) === id;
    return telegramStarsActivityPage(id, cursor, parseTelegramStarsActivityLimit(limit), undefined, verified);
  }

  @Patch('language')
  async updateLanguage(@Headers() h: Record<string, string | undefined>, @Body() body: { language?: unknown }) {
    const id = userId(h);
    if (body?.language !== null && !SUPPORTED_APP_LANGUAGES.some(language => language === body?.language)) throw new BadRequestException({ code: 'invalid_language' });
    const user = await prisma.user.update({ where: { id }, data: { appLanguage: body.language as AppLanguage | null }, select: { appLanguage: true } });
    return { appLanguage: user.appLanguage };
  }

  @Patch('profile')
  async updateProfile(@Headers() h: Record<string, string | undefined>, @Body() body: { displayName?: string; username?: string }) {
    const id = userId(h);
    if (!identityEditLimiter.allow(id)) throw new HttpException({ code: 'RATE_LIMITED' }, 429);
    if (!body || (body.displayName === undefined && body.username === undefined)) throw new BadRequestException({ code: 'identity_change_required' });
    const data: { publicDisplayName?: string; publicUsername?: string } = {};
    try {
      if (body.displayName !== undefined) data.publicDisplayName = normalizeDisplayName(body.displayName);
      if (body.username !== undefined) data.publicUsername = normalizePublicUsername(body.username);
    } catch (error) {
      if (error instanceof IdentityValidationError) throw new BadRequestException({ code: error.code });
      throw error;
    }
    try { await prisma.user.update({ where: { id }, data }); }
    catch (error) {
      if (isIdentityUniqueViolation(error)) throw new ConflictException({ code: 'username_unavailable' });
      throw error;
    }
    const identity = await ensurePublicIdentity(prisma, id);
    return { id, ...identity };
  }
}
@Controller('creators')
export class CreatorController {
  @Get(':slug')
  @Header('Cache-Control', 'private, no-store')
  async get(@Param('slug') slug: string, @Headers() h: Record<string, string | undefined>) {
    const uid = resolveSession(h.authorization?.replace(/^Bearer\s+/i, ''));
    const c = await prisma.creator.findFirst({
      where: { slug, profile: { status: 'APPROVED' } },
      include: {
        profile: true,
        telegramChannel: { select: { status: true, title: true, username: true, description: true } },
        vipOffers: { where: { status: 'ACTIVE' }, take: 1 },
        posts: {
          where: { status: 'PUBLISHED', ...viewerPostVisibility(h.authorization) }, orderBy: { publishedAt: 'desc' }, take: 12,
          include: {
            translations: true, media: { include: { media: true } },
            likes: { where: { userId: uid ?? '' } },
            _count: { select: { likes: true, comments: { where: { status: 'VISIBLE' } } } },
          },
        },
      },
    });
    if (!c) throw new NotFoundException('Creator unavailable');
    const viewerOwnsCreator = await checkViewerOwnsCreator(prisma, uid, c.id);
    if (uid) {
      const viewed = await prisma.productEvent.findFirst({
        where: { userId: uid, creatorId: c.id, eventType: 'CREATOR_PROFILE_VIEW',
          createdAt: { gte: new Date(Date.now() - 30 * 60 * 1000) } },
      });
      if (!viewed) await prisma.productEvent.create({ data: { userId: uid, creatorId: c.id, eventType: 'CREATOR_PROFILE_VIEW' } });
    }
    const channelAvatarUrls = await connectedTelegramChannelAvatarUrls([c.id], prisma);
    return {
      ...await publicCreator(c), viewerOwnsCreator, channelAvatarUrl: channelAvatarUrls.get(c.id) ?? null,
      tags: [], followersCount: await prisma.follow.count({ where: { creatorId: c.id } }),
      following: uid ? !!await prisma.follow.findUnique({ where: { userId_creatorId: { userId: uid, creatorId: c.id } } }) : false,
      posts: await Promise.all(c.posts.map(p => dtoPost(p, contentLanguage(h['accept-language']), Boolean(uid && !isWebViewer(h.authorization))))),
    };
  }
 @Get(':id/posts') async posts(@Param('id') id:string,@Headers() h:Record<string,string|undefined>,@Query('cursor') cursor?:string){const uid=resolveSession(h.authorization?.replace(/^Bearer\s+/i,''));const take=12;const rows=await prisma.post.findMany({where:{creatorId:id,status:'PUBLISHED',creator:{profile:{status:'APPROVED'}},...viewerPostVisibility(h.authorization)},orderBy:[{publishedAt:'desc'},{id:'desc'}],take:take+1,cursor:cursor?{id:cursor}:undefined,skip:cursor?1:0,include:{translations:true,media:{include:{media:true}},likes:{where:{userId:uid ?? ''}},_count:{select:{likes:true,comments:{where:{status:'VISIBLE'}}}}}});return {items:await Promise.all(rows.slice(0,take).map(p=>dtoPost(p, contentLanguage(h['accept-language']), Boolean(uid && !isWebViewer(h.authorization))))),nextCursor:rows.length>take?rows[take-1].id:null};}
 @Post(':id/follow') async follow(@Param('id') creatorId:string,@Headers() h:Record<string,string|undefined>){const uid=userId(h);const result=await prisma.follow.upsert({where:{userId_creatorId:{userId:uid,creatorId}},create:{userId:uid,creatorId},update:{}});const exists=await prisma.productEvent.findFirst({where:{userId:uid,creatorId,eventType:'FOLLOW_CREATOR'},orderBy:{createdAt:'desc'}});if(!exists){await prisma.productEvent.create({data:{userId:uid,creatorId,eventType:'FOLLOW_CREATOR'}});await notificationProvider.publish({event:'USER_FOLLOWED_CREATOR',subscriberId:creatorId,actorUserId:uid,entityId:creatorId,idempotencyKey:`follow:${uid}:${creatorId}`}).catch(()=>undefined);}return {following:true,creatorId:result.creatorId};}
 @Delete(':id/follow') async unfollow(@Param('id') creatorId:string,@Headers() h:Record<string,string|undefined>){const uid=userId(h);await prisma.follow.deleteMany({where:{userId:uid,creatorId}});const exists=await prisma.productEvent.findFirst({where:{userId:uid,creatorId,eventType:'UNFOLLOW_CREATOR'},orderBy:{createdAt:'desc'}});if(!exists)await prisma.productEvent.create({data:{userId:uid,creatorId,eventType:'UNFOLLOW_CREATOR'}});return {following:false,creatorId};}}
@Controller('reels') export class ReelsController { @Get() async reels(@Headers() h:Record<string,string|undefined>,@Query('cursor') cursor?:string){const rows=await prisma.post.findMany({where:{isReel:true,status:'PUBLISHED',creator:{profile:{status:'APPROVED'}},...viewerPostVisibility(h.authorization)},orderBy:[{publishedAt:'desc'},{id:'desc'}],take:13,cursor:cursor?{id:cursor}:undefined,skip:cursor?1:0,include:{translations:true,media:{include:{media:true}},creator:{include:{profile:true,telegramChannel:{select:{status:true,title:true,username:true,description:true}},vipOffers:{where:{status:'ACTIVE'},take:1}}}}});const uid=resolveSession(h.authorization?.replace(/^Bearer\s+/i,''));let ordered:any[]=rows;if(uid){const events=await prisma.productEvent.findMany({where:{userId:uid,creatorId:{in:rows.map(r=>r.creatorId)},createdAt:{gte:new Date(Date.now()-90*86400000)}},select:{creatorId:eventSelect(),eventType:true,createdAt:true}});const scores=new Map<string,number>();for(const e of events){const age=(Date.now()-e.createdAt.getTime())/86400000;scores.set(e.creatorId!, (scores.get(e.creatorId!)??0)+(e.eventType==='REEL_COMPLETE'?3:e.eventType==='FOLLOW_CREATOR'?4:e.eventType==='VIP_CTA_CLICK'?5:e.eventType==='REEL_START'?1:0)*Math.pow(.5,age/14));}ordered=diversifyCandidates([...rows].sort((a,b)=>(scores.get(b.creatorId)??0)-(scores.get(a.creatorId)??0)||a.id.localeCompare(b.id)).map((p:any)=>({ ...p, score:scores.get(p.creatorId)??0, tags:JSON.parse(p.creator.profile?.tagsJson??'[]') })));}return {items:await Promise.all(ordered.slice(0,12).map(async(p:any)=>({...await dtoPost(p, contentLanguage(h['accept-language']), Boolean(uid && !isWebViewer(h.authorization))),creator:await publicCreator(p.creator)}))),nextCursor:rows.length>12?rows[11].id:null};}}
@Controller('vip') export class VipController { @Get('creator/:id') async offer(@Param('id') creatorId:string){const v=await prisma.vipOffer.findFirst({where:{creatorId,status:'ACTIVE'},select:{id:true,title:true,description:true,priceStars:true,billingLabel:true}});if(!v)throw new NotFoundException('VIP unavailable');return v;}
 @Post(':offerId/click') async click(@Param('offerId') offerId:string,@Headers() h:Record<string,string|undefined>,@Body() body:{placement?:string}){const uid=userId(h);const offer=await prisma.vipOffer.findFirst({where:{id:offerId,status:'ACTIVE'},include:{creator:{include:{profile:true,bots:{where:{status:'ACTIVE'},take:1}}}}});if(!offer||offer.creator.profile?.status!=='APPROVED'||!offer.creator.bots[0])throw new NotFoundException('VIP unavailable');const redirect=validateApprovedVipUrl(offer.affiliateUrl);await prisma.$transaction([prisma.affiliateClick.create({data:{userId:uid,creatorId:offer.creatorId,creatorBotId:offer.creator.bots[0].id,vipOfferId:offer.id,placement:body.placement??'OTHER',source:'miniapp'}}),prisma.productEvent.create({data:{userId:uid,creatorId:offer.creatorId,eventType:'VIP_CTA_CLICK',entityId:offer.id}}),prisma.productEvent.create({data:{userId:uid,creatorId:offer.creatorId,eventType:'AFFILIATE_LINK_OPEN',entityId:offer.id}})]);return {redirectUrl:redirect,clickRecorded:true as const};}}
