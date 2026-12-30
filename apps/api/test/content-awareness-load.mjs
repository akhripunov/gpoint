// Synthetic single-tenant exact pgvector scan. Not a production latency estimate.
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
const root=process.env.PGLITE_MODULE_ROOT;
if (!root) throw Error('Set PGLITE_MODULE_ROOT to the disposable test npm prefix');
const require=createRequire(resolve(root,'package.json'));
const {PGlite}=require('@electric-sql/pglite');
const {vector}=require('@electric-sql/pglite-pgvector');
import fs from 'node:fs/promises';
import {semanticContentCandidates, hasContentIndex, vectorLiteral} from '../src/content-awareness-voyage.ts';
const pg=new PGlite({extensions:{vector}});
await pg.exec(`
CREATE TABLE "ContentAwareness" ("postId" text, "mediaAssetId" text, "creatorId" text, description text, keywords text[], "sourceVersion" text, PRIMARY KEY("postId","mediaAssetId"));
CREATE INDEX ON "ContentAwareness" ("creatorId","postId");
CREATE TABLE "Post" (id text primary key, "creatorId" text, status text, source text DEFAULT 'GPOINT', "telegramPublicationMode" text DEFAULT 'MINI_APP_AND_WEB');
CREATE TABLE "PostMedia" ("postId" text, "mediaAssetId" text);
CREATE TABLE "MediaAsset" (id text primary key, "creatorId" text, status text, kind text);
INSERT INTO "MediaAsset" VALUES ('m','c','READY','IMAGE');
CREATE TABLE "CreatorProfile" ("creatorId" text primary key, status text);
INSERT INTO "CreatorProfile" VALUES ('c','APPROVED');
`);
await pg.exec(await fs.readFile(new URL('../../../packages/db/prisma/migrations/20261230100000_content_awareness_hybrid/migration.sql',import.meta.url),'utf8'));
const db={$queryRawUnsafe:async(s,...args)=>(await pg.query(s,args)).rows};
const vec=vectorLiteral(Array.from({length:512},(_,i)=>i===0?1:0));
let prior=0;
for(const n of [10000,100000]) {
 const start=performance.now();
 await pg.exec(`
 INSERT INTO "Post" (id,"creatorId",status) SELECT i::text,'c','PUBLISHED' FROM generate_series(${prior+1},${n}) i;
 INSERT INTO "ContentAwareness" SELECT i::text,'m','c','A person wears a dress.',ARRAY['dress'],'v1' FROM generate_series(${prior+1},${n}) i;
 UPDATE "ContentAwarenessEmbedding" SET
 embedding=(ARRAY[1::real, ((("postId"::integer % 100)+1)::real/100)] || array_fill(0::real,ARRAY[510]))::vector
 WHERE "postId"::integer BETWEEN ${prior+1} AND ${n};
 ANALYZE "ContentAwareness"; ANALYZE "ContentAwarenessEmbedding"; ANALYZE "Post";
 `);
 const times=[];
 for(let i=0;i<5;i++){const t=performance.now();if(!await hasContentIndex(db,'c'))throw Error('index incomplete');const r=await semanticContentCandidates(db,'c',vec);if(r.length!==40)throw Error('wrong count');times.push(performance.now()-t);}
 times.sort((a,b)=>a-b);
 console.log(JSON.stringify({n,setupMs:Math.round(performance.now()-start),medianMs:Math.round(times[2]),p95Ms:Math.round(times[4]),engine:'PGlite/pgvector WASM, single tenant, 512d, synthetic'}));
 prior=n;
}
await pg.close();
