// Read-only comparison on the disposable database populated by feed-performance.benchmark.ts.
import { Controller, Get, Headers, Module, Query, UnauthorizedException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { performance } from 'node:perf_hooks';
import { FeedController, postDto } from '../src/feed.js';
import { selectFeedPage, encodeFeedPosition } from '../src/feed-page.js';
import { telegramMediaPost } from '../src/telegram-publication-visibility.js';
import { contentLanguage } from '../src/post-localization.js';
import { connectedTelegramChannelAvatarUrls } from '../src/telegram-channel-avatars.js';
import { createSession, resolveSession } from '../src/session.js';

const url = new URL(process.env.DATABASE_URL ?? 'invalid:');
if (process.env.NODE_ENV !== 'test' || !['127.0.0.1','localhost'].includes(url.hostname)
  || url.pathname !== '/gpoint_me110_bench_test') throw new Error('Dedicated loopback benchmark database required');
const db = new PrismaClient();
@Controller('chronological')
class ChronologicalController {
  @Get() async get(@Headers() headers: Record<string,string|undefined>, @Query('cursor') cursor?: string) {
    const uid = resolveSession(headers.authorization?.replace(/^Bearer\s+/i, ''));
    if (!uid) throw new UnauthorizedException();
    const prefs = await db.userPreference.findMany({where:{userId:uid},select:{preferenceType:true,entityType:true,entityId:true}});
    const blocked=prefs.filter(p=>p.preferenceType==='DO_NOT_RECOMMEND_CREATOR' && p.entityType==='CREATOR').map(p=>p.entityId);
    const hidden=prefs.filter(p=>p.preferenceType==='NOT_INTERESTED' && ['POST','REEL'].includes(p.entityType)).map(p=>p.entityId);
    const selected=await selectFeedPage(db,[],blocked,hidden,cursor);
    const ids=selected.slice(0,12).map(p=>p.id);
    const posts=await db.post.findMany({where:{id:{in:ids},status:'PUBLISHED',creator:{profile:{status:'APPROVED',isTestPersona:false}},...telegramMediaPost},
      include:{translations:{where:{language:'en'},orderBy:{updatedAt:'desc'}},media:{include:{media:true},orderBy:{sortOrder:'asc'}},
        creator:{include:{profile:true,telegramChannel:{select:{status:true,title:true,username:true,description:true}},
          follows:{where:{userId:uid}},vipOffers:{where:{status:'ACTIVE'},take:1}}},likes:{where:{userId:uid},select:{userId:true}},
        _count:{select:{likes:true,comments:{where:{status:'VISIBLE'}}}}}});
    const byId=new Map(posts.map(p=>[p.id,p]));
    const page=ids.flatMap(id=>{const p=byId.get(id);return p?[p]:[];});
    const avatars=await connectedTelegramChannelAvatarUrls(page.map(p=>p.creatorId),db);
    return {items:await Promise.all(page.map(p=>postDto(p,uid,avatars.get(p.creatorId)??null,contentLanguage(headers['accept-language'])))),
      nextCursor:selected.length>12?encodeFeedPosition(selected[11]):null,tab:'for-you'};
  }
}
class BenchModule {}
Module({controllers:[FeedController,ChronologicalController]})(BenchModule);
const app=await NestFactory.create(BenchModule,new FastifyAdapter(),{logger:false});
await app.listen(0,'127.0.0.1');
const origin='http://127.0.0.1:'+app.getHttpServer().address().port;
try {
  for (const user of ['bench-new','bench-active']) {
    const token=createSession(user);
    for (const [mode,path] of [['personalized','/feed/for-you'],['chronological','/chronological']]) {
      for (const concurrency of [1,4]) {
        const samples:number[]=[];
        for(let i=0;i<24;i+=concurrency) await Promise.all(Array.from({length:concurrency},async()=>{
          const start=performance.now(); const response=await fetch(origin+path,{headers:{authorization:'Bearer '+token}});
          if(!response.ok) throw new Error('HTTP '+response.status);
          await response.arrayBuffer(); if(i>=4) samples.push(performance.now()-start);
        }));
        samples.sort((a,b)=>a-b);
        console.log(JSON.stringify({user,mode,concurrency,n:samples.length,median_ms:Math.round(samples[9]),p95_ms:Math.round(samples[18]),max_ms:Math.round(samples[19])}));
      }
    }
  }
} finally { await app.close(); await db.$disconnect(); }
process.exit(0);
