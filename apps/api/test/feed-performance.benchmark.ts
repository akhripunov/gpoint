// Local-only benchmark. Requires the exact base checkout in GPOINT_BASELINE_REPO.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { FeedController } from '../src/feed.js';
import { PersonalizedReelsController } from '../src/reels-discovery.js';
import { ShowcaseController } from '../src/web-showcase.js';
import { createSession } from '../src/session.js';

const url = new URL(process.env.DATABASE_URL ?? 'invalid:');
if (process.env.NODE_ENV !== 'test' || !['127.0.0.1','localhost'].includes(url.hostname)
  || url.pathname !== '/gpoint_me110_bench_test' || process.env.GPOINT_BENCH_RESET !== 'YES' || !process.env.GPOINT_BASELINE_REPO)
  throw new Error('Dedicated loopback benchmark database and explicit reset required');
const base = pathToFileURL(resolve(process.env.GPOINT_BASELINE_REPO, 'apps/api/src') + '/').href;
const oldFeed = await import(base + 'feed.ts');
const oldReels = await import(base + 'reels-discovery.ts');
const oldShowcase = await import(base + 'web-showcase.ts');
const oldSession = await import(base + 'session.ts');
async function server(feed: any, reels: any, showcase: any) {
  class LocalModule {}
  Module({controllers:[feed,reels,showcase]})(LocalModule);
  const app = await NestFactory.create(LocalModule,new FastifyAdapter(),{logger:false});
  app.setGlobalPrefix('api');
  await app.listen(0,'127.0.0.1');
  return {app, url:'http://127.0.0.1:'+app.getHttpServer().address().port};
}
const db=new PrismaClient();
const candidate=await server(FeedController,PersonalizedReelsController,ShowcaseController);
const baseline=await server(oldFeed.FeedController,oldReels.PersonalizedReelsController,oldShowcase.ShowcaseController);
const percentile=(v:number[],p:number)=>[...v].sort((a,b)=>a-b)[Math.ceil(v.length*p)-1];
async function measure(origin:string,token:string,path:string) {
  const values:number[]=[];
  const concurrency=Math.max(1,Math.min(4,Number(process.env.GPOINT_BENCH_CONCURRENCY)||1));
  for (const count of [4,20]) {
    const timings:number[]=[];
    for(let i=0;i<count;i+=concurrency) {
      await Promise.all(Array.from({length:Math.min(concurrency,count-i)},async()=>{
        const start=performance.now();
        const response=await fetch(origin+path,token ? {headers:{authorization:'Bearer '+token}} : {});
        if(!response.ok) throw new Error('HTTP '+response.status);
        await response.arrayBuffer(); timings.push(performance.now()-start);
      }));
    }
    if(count===20) values.push(...timings);
  }
  return {n:values.length,median_ms:Math.round(percentile(values,.5)),p95_ms:Math.round(percentile(values,.95)),max_ms:Math.round(Math.max(...values))};
}
function sqlFrom(root:string) {
  const text=readFileSync(resolve(root,'apps/api/src/explore.ts'),'utf8').split('export async function queryForYou')[1];
  const match=text.match(/const candidates = await prisma\.\$queryRaw[\s\S]*?`([\s\S]*?)`;/);
  if(!match) throw new Error('SQL template not found');
  return match[1].replaceAll('${userId}','$1');
}
const oldSql=sqlFrom(process.env.GPOINT_BASELINE_REPO!), newSql=sqlFrom(resolve(import.meta.dirname,'../../..'));
async function sqlMeasure(sql:string,user:string) {
  const plan=await db.$queryRawUnsafe<any[]>('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON, TIMING OFF) '+sql,user);
  const start=performance.now(); const rows=await db.$queryRawUnsafe<any[]>(sql,user);
  return {execution_ms:plan[0]['QUERY PLAN'][0]['Execution Time'],query_and_transfer_ms:Math.round(performance.now()-start),
    creators:rows.length,event_entries:rows.reduce((n,r)=>n+(r.events?.length??0),0)};
}
try {
  for(const [authors,globalPer,personal] of [[10,5,10],[100,5,100],[1000,5,1000],[10,5,100],[10,5,1000]]){
    if(process.env.GPOINT_BENCH_CASE && !process.env.GPOINT_BENCH_CASE.split(',').includes(authors+':'+personal)) continue;
    await db.$executeRawUnsafe('TRUNCATE "User", "Creator" CASCADE');
    await db.user.createMany({data:[{id:'bench-new',telegramUserId:900000001n},{id:'bench-active',telegramUserId:900000002n}]});
    const ids=Array.from({length:authors},(_,i)=>'bench-c-'+String(i).padStart(4,'0'));
    await db.creator.createMany({data:ids.map((id,i)=>({id,slug:id,displayName:'Fixture '+i}))});
    await db.creatorProfile.createMany({data:ids.map((creatorId,i)=>({creatorId,status:'APPROVED',tagsJson:JSON.stringify(['tag'+i%4])}))});
    const media=ids.map((creatorId,i)=>({id:'bench-m-'+i,creatorId,kind:'VIDEO',storageProvider:'fixture',storageKey:'fixture/'+i+'/video',mimeType:'video/mp4',fileSize:100,status:'READY'}));
    await db.mediaAsset.createMany({data:media});
    const posts=ids.flatMap((creatorId,i)=>Array.from({length:3},(_,j)=>({id:'bench-p-'+i+'-'+j,creatorId,type:j===0?'VIDEO':'TEXT',isReel:j===0,status:'PUBLISHED',publishedAt:new Date(1800000000000+i*3000+j*1000)})));
    await db.post.createMany({data:posts});
    await db.postMedia.createMany({data:ids.map((_,i)=>({postId:'bench-p-'+i+'-0',mediaAssetId:'bench-m-'+i,sortOrder:0}))});
    const events=ids.flatMap((creatorId,i)=>Array.from({length:globalPer},(_,j)=>({id:'bench-g-'+i+'-'+j,creatorId,eventType:j%2?'POST_OPEN':'REEL_START'})));
    events.push(...Array.from({length:personal},(_,i)=>({id:'bench-u-'+i,creatorId:ids[i%authors],eventType:'POST_OPEN',userId:'bench-active'})));
    for(let i=0;i<events.length;i+=1000) await db.productEvent.createMany({data:events.slice(i,i+1000)});
    const result:any={authors,posts:posts.length,global_events:authors*globalPer,personal_events:personal,sql:{},http:{}};
    for(const user of ['bench-new','bench-active']){
      result.sql[user]={before:await sqlMeasure(oldSql,user),after:await sqlMeasure(newSql,user)};
      const tokens={before:oldSession.createSession(user),after:createSession(user)};
      result.http[user]={};
      for(const path of ['/api/feed/for-you','/api/reels']){
        const before=await measure(baseline.url,tokens.before,path), after=await measure(candidate.url,tokens.after,path);
        result.http[user][path]={before,after};
      }
    }
    result.web={};
    for(const kind of ['feed','reels']) {
      const path='/api/showcase/data?kind='+kind;
      result.web[kind]={before:await measure(baseline.url,'',path),after:await measure(candidate.url,'',path)};
    }
    console.log(JSON.stringify(result));
  }
} finally {
  await candidate.app.close(); await baseline.app.close(); await db.$disconnect();
}
process.exit(0);
