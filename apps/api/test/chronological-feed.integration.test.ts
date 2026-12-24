import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { FeedController } from '../src/feed.js';
import { PersonalizedReelsController } from '../src/reels-discovery.js';
import { ShowcaseController } from '../src/web-showcase.js';
import { createSession, createWebSession } from '../src/session.js';

const url = new URL(process.env.DATABASE_URL ?? 'invalid:');
const ci = process.env.CI === 'true' && url.hostname === '127.0.0.1' && url.pathname === '/gpoint' && url.username === 'gpoint' && url.password === 'gpoint_dev_only';
if (process.env.NODE_ENV !== 'test' || !['127.0.0.1','localhost','[::1]'].includes(url.hostname) || (!url.pathname.endsWith('_test') && !ci))
  throw new Error('Disposable loopback test database required');

test('standard Feed and Reels share chronological order, visibility and stable cursors across surfaces', async () => {
  const db=new PrismaClient(), prefix=randomUUID();
  const creators:string[]=[], users:string[]=[];
  try {
    for(let i=0;i<2;i++) users.push((await db.user.create({data:{telegramUserId:BigInt(Date.now())+BigInt(i)}})).id);
    for(let i=0;i<4;i++) creators.push((await db.creator.create({data:{slug:prefix+'-'+i,displayName:'Fixture',
      profile:{create:{status:'APPROVED',isTestPersona:i===2}}}})).id);
    const ids=Array.from({length:30},(_,i)=>prefix+'-'+String(i).padStart(2,'0'));
    const videoIds:string[]=[];
    for(let i=0;i<30;i++) {
      const video=i%2===0;
      const owner=creators[i%3===0?3:0];
      const media=await db.mediaAsset.create({data:{creatorId:owner,kind:video?'VIDEO':'IMAGE',
        storageProvider:'fixture',storageKey:prefix+'/'+i,mimeType:video?'video/webm':'image/jpeg',fileSize:10,status:'READY'}});
      await db.post.create({data:{id:ids[i],creatorId:owner,type:video?'VIDEO':'IMAGE',isReel:video,status:'PUBLISHED',
        publishedAt:new Date(Date.UTC(2035,0,1,0,0,Math.floor(i/2))),
        ...(i===18?{source:'TELEGRAM_CHANNEL',telegramPublicationMode:'MINI_APP_ONLY'}:{}),
        media:{create:{mediaAssetId:media.id,sortOrder:0}}}});
      if(video) videoIds.push(ids[i]);
    }
    for(const [i,creatorId] of creators.slice(0,3).entries()) await db.post.create({data:{id:prefix+'-extra-'+i,creatorId,
      type:'TEXT',status:i===0?'HIDDEN':'PUBLISHED',publishedAt:new Date('2040-01-01')}});
    await db.userPreference.createMany({data:[{userId:users[0],preferenceType:'NOT_INTERESTED',entityType:'POST',entityId:ids[17]},
      {userId:users[0],preferenceType:'DO_NOT_RECOMMEND_CREATOR',entityType:'CREATOR',entityId:creators[1]}]});
    await db.productEvent.createMany({data:Array.from({length:5},()=>({userId:users[0],creatorId:creators[3],eventType:'REEL_COMPLETE'}))});
    const mini={authorization:'Bearer '+createSession(users[0])}, web={authorization:'Bearer '+createWebSession(users[0])};
    const feed=new FeedController(), reels=new PersonalizedReelsController(), site=new ShowcaseController();
    const collect=async (get:(cursor?:string)=>Promise<{items:{id:string}[];nextCursor:string|null}>)=>{
      const all:string[]=[];let cursor:string|undefined;
      do {const page=await get(cursor);all.push(...page.items.map(p=>p.id));cursor=page.nextCursor??undefined;}while(cursor && all.length<10000);
      assert.equal(cursor,undefined);assert.equal(new Set(all).size,all.length);return all;
    };
    const expected=[...ids].reverse().filter(id=>id!==ids[17]);
    const miniFeed=(await collect(c=>feed.forYou(mini,c))).filter(id=>ids.includes(id));
    assert.deepEqual([...miniFeed].sort(),[...expected].sort());
    assert.deepEqual(miniFeed,expected);
    const times=miniFeed.map(id=>Math.floor(ids.indexOf(id)/2));
    assert.ok(times.every((t,i)=>i===0 || t<=times[i-1]));
    assert.deepEqual((await collect(c=>reels.get(mini,c))).filter(id=>ids.includes(id)),expected.filter(id=>videoIds.includes(id)));
    const webFeed=await collect(c=>site.data('feed',undefined,c,undefined,web));
    assert.deepEqual(webFeed.filter(id=>ids.includes(id)),[...ids].reverse().filter(id=>id!==ids[18]));
    const webReels=await collect(c=>site.data('reels',undefined,c,undefined,web));
    assert.deepEqual(webReels.filter(id=>ids.includes(id)),[...ids].reverse().filter(id=>id!==ids[18] && videoIds.includes(id)));
    let page=await feed.forYou(mini);
    while(page.nextCursor && !ids.includes(page.items.at(-1)!.id)) page=await feed.forYou(mini,page.nextCursor);
    const boundary=page.items.at(-1)!.id;
    assert.ok(ids.includes(boundary)); assert.ok(page.nextCursor);
    await db.post.update({where:{id:boundary},data:{status:'HIDDEN'}});
    const remaining:string[]=[]; let cursor:string|undefined=page.nextCursor!;
    while(cursor) {const next=await feed.forYou(mini,cursor);remaining.push(...next.items.map(p=>p.id).filter(id=>ids.includes(id)));cursor=next.nextCursor??undefined;}
    assert.deepEqual(remaining,miniFeed.slice(miniFeed.indexOf(boundary)+1));
  } finally {
    const posts=await db.post.findMany({where:{creatorId:{in:creators}},select:{id:true}});
    await db.postMedia.deleteMany({where:{postId:{in:posts.map(p=>p.id)}}});
    await db.post.deleteMany({where:{creatorId:{in:creators}}});
    await db.mediaAsset.deleteMany({where:{creatorId:{in:creators}}});
    await db.productEvent.deleteMany({where:{creatorId:{in:creators}}});
    await db.userPreference.deleteMany({where:{userId:{in:users}}});
    await db.creatorProfile.deleteMany({where:{creatorId:{in:creators}}});
    await db.creator.deleteMany({where:{id:{in:creators}}});
    await db.user.deleteMany({where:{id:{in:users}}}); await db.$disconnect();
  }
});
