import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { queryForYou } from '../src/explore.js';
import { rankForYouCandidates } from '../src/feed-ranking.js';
import { FeedController } from '../src/feed.js';
import { createSession } from '../src/session.js';

const url = new URL(process.env.DATABASE_URL ?? 'invalid:');
const ci = process.env.CI === 'true' && url.hostname === '127.0.0.1' && url.pathname === '/gpoint' && url.username === 'gpoint' && url.password === 'gpoint_dev_only';
if (process.env.NODE_ENV !== 'test' || !['127.0.0.1','localhost','[::1]'].includes(url.hostname) || (!url.pathname.endsWith('_test') && !ci))
  throw new Error('Disposable loopback test database required');

test('legacy SQL scores and ordering match compressed ranking; feed pages cover all visible posts', async () => {
  const db = new PrismaClient(), prefix = randomUUID();
  const users: string[] = [], creators: string[] = [];
  try {
    for (let i=0;i<2;i++) users.push((await db.user.create({data:{telegramUserId:BigInt(Date.now())+BigInt(i)}})).id);
    for (let i=0;i<4;i++) {
      const c=await db.creator.create({data:{slug:prefix+'-'+i,displayName:'Fixture',profile:{create:{status:'APPROVED',tagsJson:JSON.stringify(i%2?['art']:['fashion','art'])}}}});
      creators.push(c.id);
    }
    await db.follow.createMany({data:creators.map(creatorId=>({creatorId,userId:users[1]}))});
    await db.productEvent.createMany({data:Array.from({length:60},(_,i)=>({id:prefix+'-event-'+i,
      creatorId:creators[i%4],userId:users[i%3===0?0:1],eventType:['POST_OPEN','LIKE','REEL_COMPLETE','REEL_IMPRESSION'][i%4],
      createdAt:new Date(Date.now()-i*60000)}))});
    await db.userPreference.create({data:{userId:users[0],preferenceType:'DO_NOT_RECOMMEND_CREATOR',entityType:'CREATOR',entityId:creators[3]}});
    const legacySql=readFileSync(new URL('./fixtures/legacy-feed-ranking.sql',import.meta.url),'utf8');
    const source=readFileSync(new URL('../src/explore.ts',import.meta.url),'utf8').split('export async function queryForYou')[1];
    const currentSql=source.match(/const candidates = await prisma\.\$queryRaw[\s\S]*?`([\s\S]*?)`;/)![1].replaceAll('${userId}','$1');
    for (const user of users) {
      const old=await db.$queryRawUnsafe<any[]>(legacySql,user);
      const expected=rankForYouCandidates(old.map(c=>({...c,eventMultiplicity:1})),new Set(user===users[0]?[creators[3]]:[]),new Set()).map(c=>c.id);
      const compressed=await db.$queryRawUnsafe<any[]>(currentSql,user);
      for (const c of compressed) {
        const previous=old.find(x=>x.id===c.id);
        assert.equal(c.events.length*c.eventMultiplicity,previous.events.length);
        assert.equal(c.globalScore,previous.globalScore);
      }
      const oldScores=rankForYouCandidates(old.map(c=>({...c,eventMultiplicity:1})),new Set(),new Set());
      const newScores=rankForYouCandidates(compressed,new Set(),new Set());
      assert.deepEqual(newScores.map(c=>c.id),oldScores.map(c=>c.id));
      for(let i=0;i<oldScores.length;i++) assert.ok(Math.abs(oldScores[i].score-newScores[i].score)<1e-8);
      const actual=await queryForYou(user,50);
      assert.deepEqual(actual.items.map(c=>c.id),expected);
    }
    const at=new Date('2026-01-01T00:00:00Z');
    await db.post.createMany({data:Array.from({length:125},(_,i)=>({id:prefix+'-post-'+String(i).padStart(3,'0'),
      creatorId:creators[i%4],type:'TEXT',status:'PUBLISHED',publishedAt:at}))});
    await db.post.create({data:{id:prefix+'-hidden',creatorId:creators[0],type:'TEXT',status:'HIDDEN',publishedAt:at}});
    const controller=new FeedController(), headers={authorization:'Bearer '+createSession(users[0])};
    const ids:string[]=[]; let cursor:string|undefined;
    do {const page=await controller.forYou(headers,cursor); ids.push(...page.items.map(p=>p.id)); cursor=page.nextCursor??undefined;} while(cursor && ids.length<10000);
    assert.equal(cursor,undefined);
    const ownIds=ids.filter(id=>id.startsWith(prefix));
    assert.equal(ownIds.length,94);
    assert.equal(new Set(ids).size,ids.length);
    assert.ok(ownIds.every(id=>id.startsWith(prefix+'-post-') && !id.endsWith('hidden')));
    assert.equal(await db.post.count({where:{id:{in:ownIds},creatorId:creators[3]}}),0);
    const first=await controller.forYou(headers);
    const boundary=first.items.at(-1)!;
    assert.ok(boundary.id.startsWith(prefix));
    await db.post.delete({where:{id:boundary.id}});
    const next=await controller.forYou(headers,first.nextCursor!);
    assert.deepEqual(next.items.map(p=>p.id),ids.slice(12,24));
  } finally {
    await db.post.deleteMany({where:{creatorId:{in:creators}}});
    await db.userPreference.deleteMany({where:{userId:{in:users}}});
    await db.productEvent.deleteMany({where:{creatorId:{in:creators}}});
    await db.follow.deleteMany({where:{creatorId:{in:creators}}});
    await db.creatorProfile.deleteMany({where:{creatorId:{in:creators}}});
    await db.creator.deleteMany({where:{id:{in:creators}}});
    await db.user.deleteMany({where:{id:{in:users}}});
    await db.$disconnect();
  }
});
