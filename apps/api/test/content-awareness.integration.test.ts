import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { PrismaClient } from '@prisma/client';
import { awarenessSourceVersion, insertPrecomputedAwareness, retrieveContentAwareness } from '../src/content-awareness.js';

test('content awareness PostgreSQL visibility and 10k/100k retrieval', {
  skip: process.env.CONTENT_AWARENESS_TEST_DB !== 'disposable-local'
}, async () => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.port, '55439');
  const db = new PrismaClient();
  try {
    await db.creator.create({data:{id:'caqa_creator',slug:'caqa-creator',displayName:'Synthetic',profile:{create:{status:'APPROVED'}}}});
    await db.creator.create({data:{id:'caqa_other',slug:'caqa-other',displayName:'Other',profile:{create:{status:'APPROVED'}}}});
    const insert = async (from:number, to:number) => {
      assert.ok(Number.isInteger(from) && Number.isInteger(to) && from > 0 && to <= 100000);
      const series = `generate_series(${from}, ${to}) AS n`;
      await db.$executeRawUnsafe(`INSERT INTO "Post" (id,"creatorId",type,status,"publishedAt","updatedAt")
        SELECT 'caqa_p'||n,'caqa_creator','IMAGE','PUBLISHED',timestamp '2026-01-01'+n*interval '1 second',now() FROM ${series}`);
      await db.$executeRawUnsafe(`INSERT INTO "MediaAsset" (id,"creatorId",kind,"storageProvider","storageKey","mimeType","fileSize",status)
        SELECT 'caqa_m'||n,'caqa_creator','IMAGE','s3','caqa_k'||n,'image/jpeg',1,'READY' FROM ${series}`);
      await db.$executeRawUnsafe(`INSERT INTO "PostMedia" ("postId","mediaAssetId","sortOrder")
        SELECT 'caqa_p'||n,'caqa_m'||n,0 FROM ${series}`);
      await db.$executeRawUnsafe(`INSERT INTO "ContentAwareness" ("postId","mediaAssetId","creatorId",description,keywords,"sourceVersion","analyzerVersion")
        SELECT 'caqa_p'||n,'caqa_m'||n,'caqa_creator','White dress on a terrace.',ARRAY['white','dress','terrace'],
        encode(sha256(convert_to('["caqa_m'||n||'","caqa_k'||n||'"]','UTF8')),'hex'),'synthetic-v1' FROM ${series}`);
      await db.$executeRawUnsafe('ANALYZE "ContentAwareness"');
      await db.$executeRawUnsafe('ANALYZE "Post"');
    };
    for (const [from,to] of [[1,10000],[10001,100000]]) {
      await insert(from,to);
      const start = performance.now();
      const hits = await retrieveContentAwareness(db,{creatorId:'caqa_creator',text:'белое платье на террасе'});
      const ms = performance.now()-start;
      assert.equal(hits.length,3);
      assert.ok(hits.every(h=>h.postId.startsWith('caqa_p')));
      assert.equal((await retrieveContentAwareness(db,{creatorId:'caqa_other',text:'white dress'})).length,0);
      console.log(JSON.stringify({publications:to,retrievalMs:Math.round(ms*10)/10,returned:hits.length}));
    }
    const latest = await retrieveContentAwareness(db,{creatorId:'caqa_creator',text:'latest photo'});
    assert.equal(latest[0]?.postId,'caqa_p100000');
    const previous = await retrieveContentAwareness(db,{creatorId:'caqa_creator',text:'that dress',previousPostId:'caqa_p7'});
    assert.equal(previous[0]?.postId,'caqa_p7');
    const byDate = await retrieveContentAwareness(db,{creatorId:'caqa_creator',text:'white dress 2026-01-01'});
    assert.ok(byDate.length > 0);
    assert.equal((await retrieveContentAwareness(db,{creatorId:'caqa_creator',text:'red jacket'})).length,0);
    await db.post.update({where:{id:'caqa_p8'},data:{source:'TELEGRAM_CHANNEL',telegramPublicationMode:'MINI_APP_ONLY'}});
    assert.equal((await retrieveContentAwareness(db,{creatorId:'caqa_creator',text:'photo',postId:'caqa_p8'})).length,1);
    assert.equal((await retrieveContentAwareness(db,{creatorId:'caqa_creator',text:'photo',postId:'caqa_p8',web:true})).length,0);
    await db.post.update({where:{id:'caqa_p100000'},data:{status:'HIDDEN'}});
    await db.mediaAsset.update({where:{id:'caqa_m99999'},data:{storageKey:'changed'}});
    assert.equal((await retrieveContentAwareness(db,{creatorId:'caqa_creator',text:'latest',postId:'caqa_p100000'})).length,0);
    assert.equal((await retrieveContentAwareness(db,{creatorId:'caqa_creator',text:'that',previousPostId:'caqa_p99999'})).length,0);
    assert.equal((await retrieveContentAwareness(db,{creatorId:'caqa_other',text:'that',postId:'caqa_p1'})).length,0);
    await db.contentAwareness.delete({where:{postId_mediaAssetId:{postId:'caqa_p2',mediaAssetId:'caqa_m2'}}});
    const backfill = {creatorId:'caqa_creator',postId:'caqa_p2',mediaAssetId:'caqa_m2',
      sourceVersion:awarenessSourceVersion('caqa_m2','caqa_k2'),description:'White dress on a terrace.',
      keywords:['white','dress'],analyzerVersion:'synthetic-v1'};
    assert.equal(await db.$transaction(tx=>insertPrecomputedAwareness(tx,{...backfill,creatorId:'caqa_other'})),false);
    assert.equal(await db.$transaction(tx=>insertPrecomputedAwareness(tx,{...backfill,sourceVersion:'stale'})),false);
    assert.equal(await db.$transaction(tx=>insertPrecomputedAwareness(tx,backfill)),true);
    assert.equal(await db.$transaction(tx=>insertPrecomputedAwareness(tx,backfill)),false);
    await db.postMedia.deleteMany({where:{postId:'caqa_p1'}});
    await db.post.delete({where:{id:'caqa_p1'}});
    assert.equal(await db.contentAwareness.count({where:{postId:'caqa_p1'}}),0);
  } finally { await db.$disconnect(); }
});
