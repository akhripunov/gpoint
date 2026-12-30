// Disposable PostgreSQL/pgvector WASM integration. No network or production DB.
// Set PGLITE_MODULE_ROOT to a local npm prefix containing the two test packages.
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { indexContentAwarenessTick, semanticContentCandidates, embedContentQuery,
  contentVoyagePolicy, hasContentIndex } from '../src/content-awareness-voyage.ts';
import { awarenessSourceVersion } from '../src/content-awareness.ts';
const root = process.env.PGLITE_MODULE_ROOT;
if (!root) throw Error('Set PGLITE_MODULE_ROOT to the disposable test npm prefix');
const require = createRequire(resolve(root, 'package.json'));
const { PGlite } = require('@electric-sql/pglite');
const { vector } = require('@electric-sql/pglite-pgvector');
const pg = new PGlite({ extensions: { vector } });
try {
  await pg.exec(`
    CREATE TABLE "ContentAwareness" ("postId" text, "mediaAssetId" text, "creatorId" text,
      description text, keywords text[], "sourceVersion" text, PRIMARY KEY("postId","mediaAssetId"));
    CREATE TABLE "Post" (id text primary key, "creatorId" text, status text, source text DEFAULT 'GPOINT',
      "telegramPublicationMode" text DEFAULT 'MINI_APP_AND_WEB');
    CREATE TABLE "PostMedia" ("postId" text, "mediaAssetId" text);
    CREATE TABLE "CreatorProfile" ("creatorId" text primary key, status text);
    CREATE TABLE "MediaAsset" (id text primary key, "creatorId" text, status text, "storageKey" text, kind text DEFAULT 'IMAGE');
    INSERT INTO "CreatorProfile" VALUES ('c','APPROVED'),('other','APPROVED');
    INSERT INTO "Post" (id,"creatorId",status) VALUES ('p','c','PUBLISHED'),('q','other','PUBLISHED'),('hidden','c','DRAFT');
    INSERT INTO "MediaAsset" (id,"creatorId",status,"storageKey") VALUES
      ('m','c','READY','key'),('n','other','READY','key'),('h','c','READY','key');
    INSERT INTO "PostMedia" VALUES ('p','m'),('q','n'),('hidden','h');
  `);
  for (const [p,m,c] of [['p','m','c'],['q','n','other'],['hidden','h','c']])
    await pg.query('INSERT INTO "ContentAwareness" VALUES ($1,$2,$3,$4,$5,$6)',
      [p,m,c,'A person wears a black dress.',['black','dress'],awarenessSourceVersion(m,'key')]);
  const migration = new URL('../../../packages/db/prisma/migrations/20261230100000_content_awareness_hybrid/migration.sql', import.meta.url);
  await pg.exec(await readFile(migration,'utf8'));
  const db = {
    $queryRawUnsafe: async (sql,...args) => (await pg.query(sql,args)).rows,
    $executeRawUnsafe: async (sql,...args) => (await pg.query(sql,args)).affectedRows,
    $executeRaw: async (strings,...args) => {
      let sql=strings[0]; for(let i=0;i<args.length;i++) sql += '$'+(i+1)+strings[i+1];
      return (await pg.query(sql,args)).affectedRows;
    },
    $queryRaw: async (strings,...args) => {
      let sql=strings[0]; for(let i=0;i<args.length;i++) sql += '$'+(i+1)+strings[i+1];
      return (await pg.query(sql,args)).rows;
    }
  };
  Object.assign(process.env,{GPOINT_CONTENT_VOYAGE_ENABLED:'true',GPOINT_CONTENT_VOYAGE_PRIVACY_CONFIRMED:'true',
    GPOINT_CONTENT_VOYAGE_API_KEY:'synthetic-test-key'});
  const vector=Array.from({length:512},(_,i)=>i===0?1:0);
  let calls=0;
  globalThis.fetch=async (_url,opts)=>{
    calls++; const body=JSON.parse(opts.body);
    assert.equal(body.model,'voyage-4-lite');
    return {ok:true,json:async()=>({usage:{total_tokens:42},data:body.input.map((_,index)=>({index,embedding:vector}))})};
  };
  await indexContentAwarenessTick(db);
  assert.equal(calls,1);
  await indexContentAwarenessTick(db);
  assert.equal(calls,1,'unchanged descriptions must not be reindexed');
  await pg.exec(`UPDATE "ContentAwareness" SET keywords=ARRAY['updated'], "sourceVersion"="sourceVersion" || '-metadata' WHERE "postId"='p'`);
  await indexContentAwarenessTick(db);
  assert.equal(calls,1,'metadata changes must not reindex the same description');
  await pg.exec(`UPDATE "ContentAwareness" SET "sourceVersion"=left("sourceVersion",length("sourceVersion")-9) WHERE "postId"='p'`);
  const v=await embedContentQuery(db,'Which photo has a black dress?');
  assert.ok(v); assert.equal(calls,2);
  assert.equal(await embedContentQuery(db,'Which photo has a black dress?'),v);
  assert.equal(calls,2,'repeat query should be cached');
  assert.equal(await hasContentIndex(db,'c'),true);
  assert.deepEqual((await semanticContentCandidates(db,'c',v)).map(r=>r.postId),['p']);
  assert.deepEqual((await semanticContentCandidates(db,'other',v)).map(r=>r.postId),['q']);
  await pg.exec(`UPDATE "Post" SET source='TELEGRAM_CHANNEL', "telegramPublicationMode"='MINI_APP_ONLY' WHERE id='p'`);
  assert.equal(await hasContentIndex(db,'c',true),false,'web must not see mini-app-only posts');
  assert.equal(await hasContentIndex(db,'c',false),true);
  await pg.exec(`UPDATE "ContentAwareness" SET description='A person wears a white dress.' WHERE "postId"='p'`);
  assert.equal((await semanticContentCandidates(db,'c',v)).length,0,'changed content must invalidate the vector');
  await indexContentAwarenessTick(db); assert.equal(calls,3);
  assert.equal((await semanticContentCandidates(db,'c',v)).length,1);
  const usage=(await pg.query('SELECT * FROM "ContentAwarenessEmbeddingUsage" ORDER BY kind')).rows;
  assert.equal(usage.length,2);
  assert.equal(Number(usage.reduce((n,r)=>n+BigInt(r.reportedTokens),0n)),126);
  assert.equal(Number(usage.reduce((n,r)=>n+BigInt(r.unconfirmedRequests),0n)),0);
  await pg.exec(`UPDATE "ContentAwarenessEmbeddingUsage" SET "estimatedNanoUsd"=999999999`);
  assert.ok(await embedContentQuery(db,'Which photo has a red jacket?'));
  assert.equal(calls,4,'usage totals never impose a daily spending cap');
  delete process.env.GPOINT_CONTENT_VOYAGE_PRIVACY_CONFIRMED;
  assert.equal(contentVoyagePolicy(),null);
  console.log('PGVECTOR_SQL_INTEGRATION=PASS');
} finally { await pg.close(); }
