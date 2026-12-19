import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { createSession } from '../src/session.js';
import { creatorImportedContentForSession } from '../src/creator-imported-content.js';

test('creator status SQL groups revisions and albums and isolates owners', { skip: !process.env.GPOINT_STATUS_PG_TEST }, async () => {
  const db = new PrismaClient();
  const users: string[] = [], creators: string[] = [];
  try {
    for (let i=0;i<2;i++) {
      const user = await db.user.create({data:{telegramUserId:BigInt('8'+Date.now()+String(i))}}); users.push(user.id);
      const creator = await db.creator.create({data:{displayName:'Fixture',slug:'status-'+randomUUID(),
        profile:{create:{status:'APPROVED'}},owners:{create:{userId:user.id}}}}); creators.push(creator.id);
      const channel = await db.telegramChannel.create({data:{creatorId:creator.id,telegramChatId:'-'+randomUUID(),status:'CONNECTED',connectedAt:new Date()}});
      const post = await db.post.create({data:{creatorId:creator.id,source:'TELEGRAM_CHANNEL',type:'IMAGE',status:'PUBLISHED',
        telegramChannelId:channel.id,telegramSourceChatId:channel.telegramChatId,telegramMessageId:1,telegramMediaGroupId:'album',caption:'Original'}});
      for (const [messageId,groupId,state,reason] of [[1,'album','DONE','published'],[2,'album','DONE','published'],[3,null,'RETRY','budget-paused'],[4,null,'REVIEW','analysis-uncertain']] as const) {
        await db.smartImportJob.create({data:{channelId:channel.id,chatId:channel.telegramChatId,messageId,groupId,version:randomUUID(),
          state,reason,payload:{},result:state==='DONE'?{postId:post.id}:{},nextAttemptAt:new Date('2099-01-01T00:00:00Z')}});
      }
    }
    const a=await creatorImportedContentForSession(createSession(users[0]),{filter:'ALL',language:'ru'},db as any);
    assert.equal(a.stats.totalImported,1); assert.equal(a.stats.attention,1); assert.equal(a.stats.processing,1);
    assert.equal(a.items.length,3); assert.ok(a.items.some(x=>x.status==='RETRY' && x.reason?.toLowerCase().includes('budget')));
    const b=await creatorImportedContentForSession(createSession(users[1]),{filter:'PUBLISHED'},db as any);
    assert.equal(b.items.length,1); assert.notEqual(a.items.find(x=>x.status==='PUBLISHED')?.postId,b.items[0].postId);
  } finally {
    for(const id of creators) {
      const channels=await db.telegramChannel.findMany({where:{creatorId:id}});
      await db.smartImportJob.deleteMany({where:{channelId:{in:channels.map(c=>c.id)}}});
      await db.post.deleteMany({where:{creatorId:id}});
      await db.telegramChannel.deleteMany({where:{creatorId:id}});
      await db.creatorOwner.deleteMany({where:{creatorId:id}});
      await db.creatorProfile.deleteMany({where:{creatorId:id}});
      await db.creator.deleteMany({where:{id}});
    }
    await db.user.deleteMany({where:{id:{in:users}}}); await db.$disconnect();
  }
});
