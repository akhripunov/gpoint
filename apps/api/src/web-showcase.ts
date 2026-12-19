import { Controller, Get, Headers, NotFoundException, Param, Query, Res, Patch, Body, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { resolveSession } from './session.js';
import { connectedTelegramChannelAvatarUrls } from './telegram-channel-avatars.js';
import { localizedPostCaption, contentLanguage } from './post-localization.js';
import { imageUrl } from './media-delivery.js';
import { ShowcasePage, type ShowcaseData } from '@gpoint/contracts/showcase';

const db = new PrismaClient();
const origin = 'https://gpoint.one';
export const publicProfile = { status: 'APPROVED', isTestPersona: false, publicWebEnabled: true };
export const publicPost = { status: 'PUBLISHED', safetyClassification: 'SAFE', creator: { profile: publicProfile } };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export const safeJson = (x: unknown) => JSON.stringify(x).replace(/</g, String.fromCharCode(92) + 'u003c').replace(/\u2028/g, String.fromCharCode(92) + 'u2028').replace(/\u2029/g, String.fromCharCode(92) + 'u2029');
const include = { translations: true, creator: { include: { profile: true } }, media: { include: { media: true }, orderBy: { sortOrder: 'asc' as const } }, _count: { select: { likes: true, comments: { where: { status: 'VISIBLE' } } } } };

async function dto(p: any, lang: string, uid?: string) {
  const avatars = await connectedTelegramChannelAvatarUrls([p.creatorId], db);
  const liked = uid ? !!await db.postLike.findUnique({ where: { userId_postId: { userId: uid, postId: p.id } }, select: { id: true } }) : false;
  return { id:p.id, isReel:p.isReel, caption:localizedPostCaption(p,lang), publishedAt:p.publishedAt?.toISOString() ?? null,
    likesCount:p._count.likes, commentsCount:p._count.comments, likedByMe:liked,
    creator:{ id:p.creator.id, slug:p.creator.slug, displayName:p.creator.displayName, bio:p.creator.profile?.bio, avatarUrl:avatars.get(p.creatorId) ?? null },
    media:p.media.filter((m:any) => m.media.status === 'READY' && m.media.creatorId === p.creatorId).map((m:any) => ({
      id:m.media.id, kind:m.media.kind, width:m.media.width, height:m.media.height, blurHash:m.media.blurHash, readUrl:imageUrl(m.media.id,'FEED')
    })) };
}
function language(q?: string, header?: string) { return q === 'ru' || q === 'en' ? q : contentLanguage(header); }
function pathFor(kind:string, id:string) { return '/' + kind + '/' + encodeURIComponent(id); }

@Controller('showcase')
export class ShowcaseController {
  @Get('data') async data(@Query('kind') kind = 'feed', @Query('id') id?: string, @Query('cursor') cursor?: string,
    @Query('lang') lang?: string, @Headers() headers?: Record<string,string|undefined>): Promise<ShowcaseData> {
    if (!['feed','reels','model','post','reel'].includes(kind)) throw new NotFoundException();
    const l=language(lang,headers?.['accept-language']);
    const uid=resolveSession(headers?.authorization?.replace(/^Bearer\s+/i,'')) ?? undefined;
    let model: ShowcaseData['model'];
    if (kind === 'model') {
      const c=await db.creator.findFirst({where:{slug:id ?? '',profile:publicProfile},include:{profile:true}});
      if (!c) throw new NotFoundException();
      const avatars=await connectedTelegramChannelAvatarUrls([c.id],db);
      const [postsCount,reelsCount]=await Promise.all([
        db.post.count({where:{...publicPost,creatorId:c.id,isReel:false}}),
        db.post.count({where:{...publicPost,creatorId:c.id,isReel:true}})
      ]);
      model={id:c.id,slug:c.slug,displayName:c.displayName,bio:c.profile?.bio ?? null,avatarUrl:avatars.get(c.id) ?? null,postsCount,reelsCount};
    }
    const where:any={...publicPost};
    if (kind === 'feed' || kind === 'reels') where.isReel=kind==='reels';
    if (kind === 'model') where.creatorId=model!.id;
    if (kind === 'post' || kind === 'reel') { where.id=id ?? ''; where.isReel=kind==='reel'; }
    if (cursor && !await db.post.findFirst({where:{...where,id:cursor},select:{id:true}})) throw new NotFoundException('cursor unavailable');
    const rows=await db.post.findMany({where,include,orderBy:[{publishedAt:'desc'},{id:'desc'}],take:13,
      ...(cursor ? {cursor:{id:cursor},skip:1} : {})});
    if ((kind==='post'||kind==='reel') && !rows.length) throw new NotFoundException();
    const page=rows.slice(0,12);
    return { kind:kind as ShowcaseData['kind'], id:id ?? null, lang:l, model, items:await Promise.all(page.map(p=>dto(p,l,uid))),
      nextCursor:rows.length>12 ? page.at(-1)!.id : null };
  }
  @Get('comments/:id') async comments(@Param('id') id:string,@Query('cursor') cursor?:string,@Headers() headers?:Record<string,string|undefined>) {
    if (!await db.post.findFirst({where:{...publicPost,id},select:{id:true}})) throw new NotFoundException();
    if (cursor && !await db.postComment.findFirst({where:{id:cursor,postId:id,publicWebEnabled:true,status:'VISIBLE'},select:{id:true}})) throw new NotFoundException();
    const rows=await db.postComment.findMany({where:{postId:id,status:'VISIBLE',publicWebEnabled:true},
      include:{user:{select:{publicDisplayName:true,firstName:true}}},orderBy:[{createdAt:'desc'},{id:'desc'}],take:21,
      ...(cursor ? {cursor:{id:cursor},skip:1} : {})});
    const uid=resolveSession(headers?.authorization?.replace(/^Bearer\s+/i,''));
    const owners=await db.creatorOwner.findMany({where:{userId:{in:rows.map(r=>r.userId)},role:'OWNER',creator:{profile:{status:'APPROVED'}}},select:{userId:true,creatorId:true}});
    const avatars=await connectedTelegramChannelAvatarUrls(owners.map(o=>o.creatorId),db);
    const byUser=new Map(owners.map(o=>[o.userId,avatars.get(o.creatorId) ?? null]));
    return {items:rows.slice(0,20).map(r=>({id:r.id,name:r.user.publicDisplayName || 'Member',text:r.text,createdAt:r.createdAt,avatarUrl:byUser.get(r.userId) ?? null,canDelete:!!uid && r.userId===uid})),
      nextCursor:rows.length>20 ? rows[19].id : null};
  }
  @Get('consent') async getConsent(@Headers() headers:Record<string,string|undefined>) {
    const uid=resolveSession(headers.authorization?.replace(/^Bearer\s+/i,''));
    if (!uid) throw new UnauthorizedException();
    const owner=await db.creatorOwner.findFirst({where:{userId:uid,role:'OWNER',creator:{profile:{isTestPersona:false}}},include:{creator:{include:{profile:true}}}});
    if (!owner?.creator.profile) throw new NotFoundException();
    return {enabled:owner.creator.profile.publicWebEnabled};
  }
  @Patch('consent') async ownConsent(@Headers() headers:Record<string,string|undefined>,@Body() body:{enabled?:unknown}) {
    const uid=resolveSession(headers.authorization?.replace(/^Bearer\s+/i,''));
    if (!uid) throw new UnauthorizedException();
    if (typeof body.enabled !== 'boolean') throw new ForbiddenException();
    const owner=await db.creatorOwner.findFirst({where:{userId:uid,role:'OWNER',creator:{profile:{isTestPersona:false}}},select:{creatorId:true}});
    if (!owner) throw new ForbiddenException();
    await db.creatorProfile.update({where:{creatorId:owner.creatorId},data:{publicWebEnabled:body.enabled}});
    return {enabled:body.enabled};
  }
  @Get('robots.txt') robots(@Res() res:any) {
    return res.type('text/plain').send('User-agent: *\nDisallow: /api/\nDisallow: /messages\nDisallow: /miniapp\nDisallow: /creator\nDisallow: /admin\nSitemap: '+origin+'/sitemap.xml\n');
  }
  @Get('sitemap.xml') async sitemap(@Res() res:any) {
    const [models,posts]=await Promise.all([
      db.creator.findMany({where:{profile:publicProfile},select:{slug:true}}),
      db.post.findMany({where:publicPost,select:{id:true,isReel:true,updatedAt:true}})
    ]);
    const paths=['/','/reels',...models.map(c=>pathFor('model',c.slug)),...posts.map(p=>pathFor(p.isReel?'reel':'post',p.id))];
    return res.type('application/xml').header('Cache-Control','no-store').send('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+
      paths.flatMap(p=>['en','ru'].map(l=>'<url><loc>'+escapeHtml(origin+p+'?lang='+l)+'</loc></url>')).join('')+'</urlset>');
  }
  @Get('page') async page(@Query('path') path:string,@Query('lang') lang:string,@Res() res:any) {
    const match=/^\/(?:((?:model|post|reel))\/([a-zA-Z0-9_-]{1,128})|(reels))?\/?$/.exec(path ?? '/');
    if (!match) return res.code(404).send();
    let data:ShowcaseData;
    try { data=await this.data(match[1] ?? (match[3]?'reels':'feed'),match[2],undefined,lang); }
    catch (e) { if(e instanceof NotFoundException) return res.code(404).send(); throw e; }
    const title=data.model ? data.model.displayName+' · GPoint' : data.items.length && (data.kind==='post'||data.kind==='reel') ? data.items[0].creator.displayName+' · GPoint' : data.kind==='reels' ? 'Reels · GPoint' : 'GPoint — Discover creators';
    const description=(data.model?.bio || ((data.kind==='post'||data.kind==='reel') && data.items[0]?.caption) || 'Explore public creator posts and Reels on GPoint.').slice(0,300);
    const url=origin+(path || '/');
    const image=data.model?.avatarUrl ?? data.items[0]?.media.find(m=>m.kind==='IMAGE')?.readUrl;
    const ogImage=image ? '<meta property="og:image" content="'+escapeHtml(new URL(image,origin).toString())+'">' : '';
    const schema=data.model ? {'@context':'https://schema.org','@type':'Person',name:data.model.displayName,url} :
      data.kind==='post' || data.kind==='reel' ? {'@context':'https://schema.org','@type':'SocialMediaPosting',headline:title,description,url,datePublished:data.items[0].publishedAt,author:{'@type':'Person',name:data.items[0].creator.displayName}} : {'@context':'https://schema.org','@type':'WebSite',name:'GPoint',url:origin};
    const e=escapeHtml;
    const html=renderToString(h(ShowcasePage,{data}));
    return res.type('text/html').header('Cache-Control','no-store').send('<!doctype html><html lang="'+data.lang+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+e(title)+'</title><meta name="description" content="'+e(description)+'"><link rel="canonical" href="'+e(url+'?lang='+data.lang)+'"><link rel="alternate" hreflang="en" href="'+e(url+'?lang=en')+'"><link rel="alternate" hreflang="ru" href="'+e(url+'?lang=ru')+'"><meta property="og:title" content="'+e(title)+'"><meta property="og:description" content="'+e(description)+'"><meta property="og:url" content="'+e(url)+'"><meta property="og:type" content="website">'+ogImage+'<link rel="stylesheet" href="/assets/web.css"><script type="application/ld+json">'+safeJson(schema)+'</script></head><body><div id="showcase">'+html+'</div><script id="showcase-data" type="application/json">'+safeJson(data)+'</script><script type="module" src="/assets/web.js"></script></body></html>');
  }
}
