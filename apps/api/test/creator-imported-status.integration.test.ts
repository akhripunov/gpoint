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
          state,reason,payload:{},result:{connectedAt:channel.connectedAt!.toISOString(),...(state==='DONE'?{postId:post.id}:{})},nextAttemptAt:new Date('2099-01-01T00:00:00Z')}});
      }
    }
    const a=await creatorImportedContentForSession(createSession(users[0]),{filter:'ALL',language:'ru'},db as any);
    assert.equal(a.stats.totalImported,1); assert.equal(a.stats.attention,1); assert.equal(a.stats.processing,1);
    assert.equal(a.items.length,3); assert.ok(a.items.some(x=>x.status==='RETRY' && x.reason?.toLowerCase().includes('budget')));
    const channel = await db.telegramChannel.findUniqueOrThrow({where:{creatorId:creators[0]}});
    const oldChat = channel.telegramChatId;
    const generation = channel.connectedAt!.toISOString();
    await db.productEvent.create({data:{creatorId:creators[0],userId:users[0],eventType:'SMART_IMPORT_CHANNEL_CONSENT',
      entityType:'TELEGRAM_CHANNEL',entityId:channel.id,metadataJson:{chatId:oldChat,connectedAt:generation}}});
    const hidden = await db.post.create({data:{creatorId:creators[0],source:'TELEGRAM_CHANNEL',type:'IMAGE',status:'HIDDEN',
      telegramChannelId:channel.id,telegramSourceChatId:oldChat,telegramMessageId:5,caption:'Hidden'}});
    await db.telegramChannel.update({where:{id:channel.id},data:{status:'DISCONNECTED'}});
    const disconnected=await creatorImportedContentForSession(createSession(users[0]),{filter:'ALL'},db as any);
    assert.equal(disconnected.stats.totalImported,1);
    assert.ok(disconnected.items.some(x=>x.postId===hidden.id && x.status==='HIDDEN' && x.channelStatus==='DISCONNECTED'));
    assert.ok(disconnected.items.some(x=>x.status==='RETRY' && x.channelStatus==='DISCONNECTED'));
    const reconnectAt=new Date(Date.now()+1000);
    await db.telegramChannel.update({where:{id:channel.id},data:{status:'CONNECTED',connectedAt:reconnectAt}});
    await db.productEvent.create({data:{creatorId:creators[0],userId:users[0],eventType:'SMART_IMPORT_CHANNEL_CONSENT',
      entityType:'TELEGRAM_CHANNEL',entityId:channel.id,metadataJson:{chatId:oldChat,connectedAt:reconnectAt.toISOString()}}});
    await db.smartImportJob.create({data:{channelId:channel.id,chatId:oldChat,messageId:6,version:randomUUID(),
      state:'QUEUED',payload:{},result:{connectedAt:reconnectAt.toISOString()},createdAt:reconnectAt}});
    const reconnect=await creatorImportedContentForSession(createSession(users[0]),{filter:'ALL'},db as any);
    assert.equal(reconnect.items.length,5);
    assert.ok(reconnect.items.some(x=>x.postId===hidden.id && x.channelStatus==='CONNECTED'));
    const newChat='-'+randomUUID();
    await db.telegramChannel.update({where:{id:channel.id},data:{telegramChatId:newChat,connectedAt:new Date()}});
    await db.smartImportJob.create({data:{channelId:channel.id,chatId:newChat,messageId:1,version:randomUUID(),state:'QUEUED',payload:{}}});
    // A forged or stale job without a saved ownership grant must not become visible.
    await db.smartImportJob.create({data:{channelId:channel.id,chatId:'foreign-chat',messageId:99,version:randomUUID(),
      state:'REVIEW',payload:{},result:{connectedAt:generation}}});
    const replaced=await creatorImportedContentForSession(createSession(users[0]),{filter:'ALL'},db as any);
    assert.equal(replaced.items.length,6);
    assert.ok(replaced.items.some(x=>x.postId===hidden.id && x.channelStatus==='PREVIOUS'));
    assert.ok(replaced.items.some(x=>x.status==='RETRY' && x.channelStatus==='PREVIOUS'));
    assert.ok(!replaced.items.some(x=>x.id.includes('foreign-chat')));
    const otherChannel=await db.telegramChannel.findUniqueOrThrow({where:{creatorId:creators[1]}});
    await db.smartImportJob.create({data:{channelId:otherChannel.id,chatId:oldChat,messageId:77,version:randomUUID(),
      state:'REVIEW',payload:{},result:{connectedAt:generation}}});
    const isolated=await creatorImportedContentForSession(createSession(users[0]),{filter:'ALL'},db as any);
    assert.ok(!isolated.items.some(x=>x.id.includes(otherChannel.id)));
    assert.equal(isolated.items.length,6);
    const hiddenOnly=await creatorImportedContentForSession(createSession(users[0]),{filter:'HIDDEN'},db as any);
    assert.deepEqual(hiddenOnly.items.map(x=>x.postId),[hidden.id]);
    const b=await creatorImportedContentForSession(createSession(users[1]),{filter:'PUBLISHED'},db as any);
    assert.equal(b.items.length,1); assert.notEqual(a.items.find(x=>x.status==='PUBLISHED')?.postId,b.items[0].postId);
  } finally {
    for(const id of creators) {
      const channels=await db.telegramChannel.findMany({where:{creatorId:id}});
      await db.smartImportJob.deleteMany({where:{channelId:{in:channels.map(c=>c.id)}}});
      await db.productEvent.deleteMany({where:{creatorId:id}});
      await db.post.deleteMany({where:{creatorId:id}});
      await db.telegramChannel.deleteMany({where:{creatorId:id}});
      await db.creatorOwner.deleteMany({where:{creatorId:id}});
      await db.creatorProfile.deleteMany({where:{creatorId:id}});
      await db.creator.deleteMany({where:{id}});
    }
    await db.user.deleteMany({where:{id:{in:users}}}); await db.$disconnect();
  }
});
