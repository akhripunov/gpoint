import test from 'node:test'; import assert from 'node:assert/strict';
import { decodeCursor, encodeCursor, popularScore, trendingScore, validateSlug } from '../../../packages/contracts/src/core.js';
import { isAdmin, mediaKeyIsSafe, validateApprovedVipUrl } from '../src/security.js';
import { browserDevAuthAllowed, devAuthAllowed } from '../src/auth.js';
import { mediaStorageFromEnv, signedBunnyMediaUrl, mediaStorageForProvider } from '../src/media-storage.js';
import { DISCOVERY_RANKING_CONFIG, boundedAffinity, coldStartScore, diversifyCandidates, personalizedScore, recencyDecay, smoothedRate } from '../src/discovery-ranking.js';
import { imageUrl } from '../src/media-delivery.js';
import { DeferredNotificationProvider } from '../src/notifications.js';
import { MisskeySensitiveDetectorProvider } from '../src/safety-provider.js';
test('ranking is deterministic and explainable',()=>{assert.equal(trendingScore(10,2,1),26);assert.equal(popularScore(10,2,1),26)});
test('cursor round trips and rejects invalid values',()=>{const d=new Date('2026-01-01T00:00:00Z');assert.deepEqual(decodeCursor(encodeCursor(d,'id-1')),{createdAt:d,id:'id-1'});assert.throws(()=>decodeCursor('bad'))});
test('security helpers fail closed',()=>{assert.equal(validateSlug('good-creator'),'good-creator');assert.throws(()=>validateSlug('Bad Creator'));assert.doesNotThrow(()=>validateApprovedVipUrl('https://t.me/example?startapp=x'));assert.throws(()=>validateApprovedVipUrl('https://evil.example/x'));assert.equal(isAdmin(['USER']),false);assert.equal(mediaKeyIsSafe('../secret'),false);assert.equal(devAuthAllowed('production','true'),false);assert.equal(browserDevAuthAllowed('development','true','localhost:5184','http://localhost:5184'),true);assert.equal(browserDevAuthAllowed('development','false','localhost:5184','http://localhost:5184'),false);assert.equal(browserDevAuthAllowed('development','true','example.com','https://example.com'),false);assert.equal(browserDevAuthAllowed('production','true','localhost:5184','http://localhost:5184'),false);assert.equal(browserDevAuthAllowed('development','true','127.0.0.1:3000','https://evil.example'),false)});
test('S3 storage fails closed when configuration is incomplete',()=>{assert.throws(()=>mediaStorageFromEnv({MEDIA_STORAGE_PROVIDER:'s3'}),/S3 storage configuration missing/);assert.throws(()=>mediaStorageFromEnv({MEDIA_STORAGE_PROVIDER:'s3',S3_ENDPOINT:'https://s3.example',S3_REGION:'us-east-1',S3_BUCKET:'gpoint',S3_ACCESS_KEY_ID:'x',S3_SECRET_ACCESS_KEY:'y'}),/S3_PUBLIC_BASE_URL/);assert.equal(mediaStorageFromEnv({MEDIA_STORAGE_PROVIDER:'local'}).constructor.name,'LocalMediaStorage')});
test('discovery ranking has a deterministic low-sample guard',()=>{assert.equal(DISCOVERY_RANKING_CONFIG.trendingWindowHours,24);assert.ok(smoothedRate(1,1)<1);assert.equal(coldStartScore(0),1);assert.equal(coldStartScore(7*24),0)});
test('media delivery is signed when imgproxy is explicitly enabled and falls back safely',()=>{const env={IMGPROXY_ENABLED:'true',IMGPROXY_URL:'http://imgproxy',IMGPROXY_SOURCE_BASE_URL:'http://api',IMGPROXY_KEY:'00'.repeat(32),IMGPROXY_SALT:'11'.repeat(32)};const transformed=imageUrl('asset-1','FEED',env);assert.match(transformed,/^http:\/\/imgproxy\/[A-Za-z0-9_-]+\/rs:fit:640:0:0/);assert.equal(imageUrl('asset-1','ORIGINAL',env),'/media/assets/asset-1');assert.equal(imageUrl('asset-1','FEED',{IMGPROXY_ENABLED:'true'}),'/media/assets/asset-1')});
test('deferred notification provider deduplicates semantic events',async()=>{const provider=new DeferredNotificationProvider();const input={event:'POST_LIKED' as const,subscriberId:'creator-1',actorUserId:'user-1',entityId:'post-1',idempotencyKey:'like:user-1:post-1'};assert.deepEqual(await provider.publish(input),{published:false,deduped:false});assert.deepEqual(await provider.publish(input),{published:false,deduped:true})});
test('personalization is bounded, decays, and preserves exploration',()=>{assert.ok(recencyDecay(1)>recencyDecay(30));assert.ok(boundedAffinity(100)>boundedAffinity(1));assert.ok(boundedAffinity(100)<=DISCOVERY_RANKING_CONFIG.personalizationMax);const a=personalizedScore(10,8,0,0,0);const b=personalizedScore(10,0,0,0,2);assert.notEqual(a,b);assert.ok(personalizedScore(10,0,0,0,2)>10)});
test('diversity reranking avoids adjacent creator and tag repetition when alternatives exist',()=>{const items=diversifyCandidates([{id:'1',creatorId:'a',tags:['x'],score:10},{id:'2',creatorId:'a',tags:['x'],score:9},{id:'3',creatorId:'b',tags:['y'],score:8}]);assert.equal(items[0].id,'1');assert.equal(items[1].id,'3');});
test('sensitive-detector provider consumes official response shape and maps explicit predictions',async()=>{const previous=globalThis.fetch;globalThis.fetch=async()=>new Response(JSON.stringify({success:true,result:{results:[{success:true,predictions:[{className:'Porn',probability:0.97},{className:'Neutral',probability:0.03}]}]}}),{status:200,headers:{'content-type':'application/json'}});try{const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');const result=await new MisskeySensitiveDetectorProvider('http://detector','test-key').classify({text:'',mimeTypes:['image/png'],imageBytes:png});assert.equal(result.classification,'EXPLICIT');assert.equal(result.provider,'misskey-sensitive-detector');}finally{globalThis.fetch=previous;}});
test('sensitive-detector calibration maps Neutral to SAFE and Sexy to SUGGESTIVE',async()=>{const previous=globalThis.fetch;const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');try{for(const [label,expected] of [['Neutral','SAFE'],['Sexy','SUGGESTIVE']] as const){globalThis.fetch=async()=>new Response(JSON.stringify({success:true,result:{results:[{success:true,predictions:[{className:label,probability:0.95},{className:'Neutral',probability:label==='Neutral'?0.01:0.03}]}]}}),{status:200});const result=await new MisskeySensitiveDetectorProvider('http://detector','test-key').classify({text:'',mimeTypes:['image/png'],imageBytes:png});assert.equal(result.classification,expected);}}finally{globalThis.fetch=previous;}});
test('sensitive-detector low confidence and provider errors remain UNCERTAIN',async()=>{const previous=globalThis.fetch;const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');try{globalThis.fetch=async()=>new Response(JSON.stringify({success:true,result:{results:[{success:true,predictions:[{className:'Neutral',probability:0.7511}]}]}}),{status:200});const uncertain=await new MisskeySensitiveDetectorProvider('http://detector','test-key').classify({text:'',mimeTypes:['image/png'],imageBytes:png});assert.equal(uncertain.classification,'UNCERTAIN');globalThis.fetch=async()=>new Response('{}',{status:503});const failed=await new MisskeySensitiveDetectorProvider('http://detector','test-key').classify({text:'',mimeTypes:['image/png'],imageBytes:png});assert.equal(failed.classification,'UNCERTAIN');}finally{globalThis.fetch=previous;}});

test('Bunny S3 CDN requires scoped signed URLs and keeps local media readable', async () => {
  const env = {MEDIA_STORAGE_PROVIDER:'s3', S3_ENDPOINT:'https://de-s3.storage.bunnycdn.com', S3_REGION:'de', S3_BUCKET:'gpoint-media', S3_ACCESS_KEY_ID:'gpoint-media', S3_SECRET_ACCESS_KEY:'fixture', S3_PUBLIC_BASE_URL:'https://cdn.gpoint.one'};
  assert.throws(() => mediaStorageFromEnv(env), /Bunny CDN token key/);
  const store = mediaStorageFromEnv({...env, BUNNY_CDN_TOKEN_KEY:'fixture-cdn'});
  const key = 'telegram/channel/1/image';
  const url = new URL(await store.getReadUrl(key));
  assert.equal(url.origin, 'https://cdn.gpoint.one');
  assert.equal(url.pathname, '/' + key);
  assert.match(url.searchParams.get('token')!, /^HS256-[A-Za-z0-9_-]{43}$/);
  assert.ok(Number(url.searchParams.get('expires')) > Date.now()/1000);
  assert.equal(url.href, signedBunnyMediaUrl(env.S3_PUBLIC_BASE_URL, key, 'fixture-cdn', Number(url.searchParams.get('expires'))));
  assert.throws(() => signedBunnyMediaUrl(env.S3_PUBLIC_BASE_URL,'telegram/../secret','fixture-cdn'));
  assert.equal(mediaStorageForProvider('local', env).constructor.name,'LocalMediaStorage');
});

test('unknown and drawing detector labels cannot authorize publication', async () => {
  const previous = globalThis.fetch;
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=', 'base64');
  try {
    for (const className of ['Unknown', 'Drawing', 'NeutralButUnknown', '__proto__']) {
      globalThis.fetch = async () => new Response(JSON.stringify({
        success: true, result: { results: [{ success: true, predictions: [{ className, probability: 0.99 }] }] },
      }), { status: 200 });
      const result = await new MisskeySensitiveDetectorProvider('http://detector').classify({
        text: '', mimeTypes: ['image/png'], imageBytes: png,
      });
      assert.equal(result.classification, 'UNCERTAIN', className);
    }
  } finally { globalThis.fetch = previous; }
});

test('sensitive-detector batch preserves order and fails closed on partial responses', async () => {
  const previous = globalThis.fetch;
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const provider = new MisskeySensitiveDetectorProvider('http://detector/');
  try {
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), 'http://detector/v1/detect-images');
      assert.equal((init?.body as FormData).getAll('image0').length, 1);
      return new Response(JSON.stringify({success:true,result:{results:[
        {success:true,predictions:[{className:'Sexy',probability:0.99}]},
        {success:false,error:{code:'IMAGE_DECODE_FAILED'}},
        {success:true,predictions:[{className:'Hentai',probability:0.99}]}
      ]}}));
    };
    assert.deepEqual((await provider.classifyImages([png,png,png])).map(x=>x.classification), ['SUGGESTIVE','UNCERTAIN','EXPLICIT']);
    globalThis.fetch = async () => new Response(JSON.stringify({success:true,result:{results:[{predictions:[{className:'Neutral',probability:0.99}]}]}}));
    assert.deepEqual((await provider.classifyImages([png,png])).map(x=>x.classification), ['UNCERTAIN','UNCERTAIN']);
    globalThis.fetch = async () => { throw new Error('must not fetch oversized batch'); };
    assert.ok((await provider.classifyImages(Array(11).fill(png))).every(x=>x.classification === 'UNCERTAIN'));
  } finally { globalThis.fetch = previous; }
});

test('ambiguous and unconfirmed detector results remain uncertain', async () => {
  const previous = globalThis.fetch;
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const provider = new MisskeySensitiveDetectorProvider('http://detector');
  try {
    for (const body of [
      { result: { results: [{ success: true, predictions: [{className:'Neutral', probability:0.99}] }] } },
      { success: true, result: { results: [{ predictions: [{className:'Neutral', probability:0.99}] }] } },
      { success: true, result: { results: [{ success: true, predictions: [{className:'Neutral', probability:0.9},{className:'Porn', probability:0.9}] }] } },
      { success: true, result: { results: [{ success: true, predictions: [{className:'Neutral', probability:1.1}] }] } }
    ]) {
      globalThis.fetch = async () => new Response(JSON.stringify(body));
      assert.equal((await provider.classify({ text:'', mimeTypes:['image/png'], imageBytes:png })).classification, 'UNCERTAIN');
    }
  } finally { globalThis.fetch = previous; }
});

import { localizedPostCaption, contentLanguage } from '../src/post-localization.js';

test('post captions use stored translations only for English and fall back to sanitized text', () => {
  const post = { sourceLanguage: 'ru', caption: 'raw', sanitizedText: 'clean', translations: [
    { language: 'en', provider: 'deepseek', text: 'older', updatedAt: new Date(1) },
    { language: 'en', provider: 'deepseek', text: 'English caption', updatedAt: new Date(2) },
    { language: 'en', provider: 'fallback-untranslated', text: 'ignored', updatedAt: new Date(3) },
  ] };
  assert.equal(localizedPostCaption(post, contentLanguage('en-US')), 'English caption');
  assert.equal(localizedPostCaption(post, contentLanguage('ru-RU')), 'clean');
  assert.equal(localizedPostCaption({ ...post, translations: [] }, 'en'), 'clean');
  assert.equal(localizedPostCaption({ ...post, sourceLanguage: 'en' }, 'en'), 'clean');
  assert.equal(localizedPostCaption({ ...post, translations: [post.translations[2]] }, 'en'), 'clean');
});
