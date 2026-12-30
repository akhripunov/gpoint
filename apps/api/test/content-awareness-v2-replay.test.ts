import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { awarenessSourceVersion, contentTrait, refersToPreviousAwareness, retrieveContentAwareness } from '../src/content-awareness.js';

// Synthetic publication descriptions reproduce the distinguishing facts in the
// authorized replay. No production IDs, media, embeddings or provider calls.
const documents = [
  ['video','VIDEO','2026-12-29','Person in black mini dress takes a mirror selfie with a hand in their hair in a bedroom.'],
  ['bed','IMAGE','2026-12-28','Woman with red hair takes a selfie on a bed in a white tank top and shorts.'],
  ['cream','IMAGE','2026-12-25','Woman takes a mirror selfie in a bedroom wearing a cream sleeveless top and matching shorts.'],
  ['red','IMAGE','2026-12-25','Woman in a red top and shorts takes a mirror selfie in a bedroom with a black dog on the bed.'],
  ['couch','IMAGE','2026-12-24','Woman in a white ribbed crop top and black bottoms reclines on a couch taking a selfie.'],
  ['pink','IMAGE','2026-12-23','Person in a pink lace bra and white ruffled skirt takes a mirror selfie in a bedroom.'],
  ['pink','IMAGE','2026-12-23','Woman in lace bra and white ruffled skirt takes a mirror selfie with a phone on a tripod.'],
  ['kitchen','IMAGE','2026-12-21','Woman takes a mirror selfie in a kitchen wearing a white cat-print camisole.'],
  ['black','IMAGE','2026-12-19','Woman in a black spaghetti-strap top takes a mirror selfie in a bedroom.'],
] as const;
const docs = documents.map(([postId,kind,date,description],i) => ({
  postId, mediaAssetId:String(i), description, keywords:[] as string[],
  sourceVersion:awarenessSourceVersion(String(i),String(i)),
  postMedia:{media:{id:String(i),kind,status:'READY',creatorId:'creator',storageKey:String(i)},post:{publishedAt:new Date(date)}}
}));
const db = {post:{findFirst:async ({where}:any) => {
  const kind = where.media?.some?.media?.kind;
  const latest = docs.filter(d => !kind || d.postMedia.media.kind === kind)
    .sort((a,b) => +b.postMedia.post.publishedAt - +a.postMedia.post.publishedAt)[0];
  return latest ? {id:latest.postId} : null;
}},contentAwareness:{findMany:async ({where}: any) => docs.filter(d => {
  if (where.creatorId !== 'creator') return false;
  if (where.postId?.in && !where.postId.in.includes(d.postId)) return false;
  if (where.postMedia?.post?.id && where.postMedia.post.id !== d.postId) return false;
  if (where.postMedia?.media?.kind && where.postMedia.media.kind !== d.postMedia.media.kind) return false;
  if (where.OR && !where.OR.some((o:any) => o.postId ? o.postId === d.postId :
    o.description ? d.description.toLowerCase().includes(o.description.contains.toLowerCase()) :
    o.keywords ? o.keywords.hasSome.some((k:string) => d.keywords.includes(k)) : false)) return false;
  return true;
}).sort((a,b) => +b.postMedia.post.publishedAt - +a.postMedia.post.publishedAt)}} as never;
const cases: {n:number;q:string;expected:string}[] = JSON.parse(readFileSync(new URL('./content-awareness-v2-cases.json',import.meta.url),'utf8'));

test('17 previous publication questions select the intended post without provider calls', async () => {
  const saved = process.env.GPOINT_CONTENT_VOYAGE_ENABLED;
  process.env.GPOINT_CONTENT_VOYAGE_ENABLED = 'false';
  let previous: string | undefined;
  const results: {n:number;expected:string;actual:string|undefined}[] = [];
  const facts: Record<number,RegExp> = {1:/black mini dress/,2:/cat-print/,4:/black dog/,5:/white ribbed crop top/,
    6:/tripod/,7:/bedroom/,8:/white tank top/,9:/shorts/,11:/black mini dress/,13:/black spaghetti-strap top/,
    14:/black mini dress/,15:/bedroom/,18:/cream sleeveless top/,19:/white ribbed crop top/};
  let factsFound = 0;
  try {
    for (const item of cases) {
      const rows = await retrieveContentAwareness(db,{creatorId:'creator',text:item.q,
        previousPostId:refersToPreviousAwareness(item.q) ? previous : undefined});
      const actual = rows[0]?.postId;
      results.push({n:item.n,expected:item.expected,actual});
      if (facts[item.n]?.test(contentTrait(rows)?.text ?? '') && actual === item.expected) factsFound++;
      previous = actual;
    }
  } finally {
    if (saved === undefined) delete process.env.GPOINT_CONTENT_VOYAGE_ENABLED;
    else process.env.GPOINT_CONTENT_VOYAGE_ENABLED = saved;
  }
  const correct = results.filter(r => r.actual === r.expected).length;
  console.log('OFFLINE_TEXT_REPLAY',JSON.stringify({correct,total:results.length,factsFound,
    factsExpected:Object.keys(facts).length,misses:results.filter(r=>r.actual!==r.expected)}));
  assert.ok(correct / results.length >= .9);
  assert.ok(factsFound / Object.keys(facts).length >= .9);
});

test('independent multilingual publication requests and unsupported subjects', async () => {
  const saved = process.env.GPOINT_CONTENT_VOYAGE_ENABLED;
  process.env.GPOINT_CONTENT_VOYAGE_ENABLED = 'false';
  const examples: [string,string | undefined][] = [
    ['Find the kitchen selfie with the cat on the white top.','kitchen'],
    ['Где селфи на кровати с рыжими волосами?','bed'],
    ['¿En qué foto aparece el perro negro en la cama?','red'],
    ['Show your most recent photo.','bed'],
    ['¿Cuál es tu último vídeo?','video'],
    ['В каком посте телефон на штативе?','pink'],
    ['Which picture has the white ribbed top on the couch?','couch'],
    ['Have you posted a photo skiing on a mountain?',undefined],
  ];
  try {
    for (const [q,expected] of examples) {
      const rows = await retrieveContentAwareness(db,{creatorId:'creator',text:q});
      assert.equal(rows[0]?.postId,expected,q);
    }
  } finally {
    if (saved === undefined) delete process.env.GPOINT_CONTENT_VOYAGE_ENABLED;
    else process.env.GPOINT_CONTENT_VOYAGE_ENABLED = saved;
  }
});

test('English-first replay and independent English questions', async () => {
  const saved = process.env.GPOINT_CONTENT_VOYAGE_ENABLED;
  process.env.GPOINT_CONTENT_VOYAGE_ENABLED = 'false';
  const replay: [string,string][] = [
    ['What dress were you wearing in the mirror selfie where you touched your hair?','video'],
    ['Which animal was printed on your camisole in the kitchen selfie?','kitchen'],
    ['Was that print a single animal or a repeating pattern?','kitchen'],
    ['What color was the dog in your bedroom photo?','red'],
    ['What were you wearing in the selfie on the couch in the white top?','couch'],
    ['What held the phone in the photo with the pink lace top and white ruffled skirt?','pink'],
    ['Was that photo taken in your bedroom or somewhere else?','pink'],
    ['What were you wearing in the bed selfie with your red hair?','bed'],
    ['What color were the shorts in that bed selfie?','bed'],
    ['What outfit did you wear in your latest reel?','video'],
    ['Was your hair loose or tied up in that video?','video'],
    ['Where did you take the selfie in the black top with thin straps?','black'],
    ['What were you wearing in your most recent video?','video'],
    ['Where were you in that video?','video'],
    ['What else is in the background of that clip?','video'],
    ['Tell me about the selfie in your cream-colored outfit.','cream'],
    ['Which photo shows the white top with raised stripes?','couch'],
  ];
  const holdout: [string,string | undefined][] = [
    ['Find the kitchen selfie with the cat on the white top.','kitchen'],
    ['Which picture shows red hair while lying on a bed?','bed'],
    ['Where is the black dog in the bedroom photo?','red'],
    ['Show your most recent photo.','bed'],
    ['What is in your latest video?','video'],
    ['Which post has a phone on a tripod?','pink'],
    ['Which picture has the white ribbed top on the couch?','couch'],
    ['Find the photo with the cream sleeveless top.','cream'],
    ['Where is the black spaghetti-strap top in your photos?','black'],
    ['Which photo shows the pink lace bra and white ruffled skirt?','pink'],
    ['Have you posted a photo skiing on a mountain?',undefined],
    ['Which video shows you sailing a boat?',undefined],
  ];
  let previous: string | undefined;
  let replayCorrect = 0, holdoutCorrect = 0;
  const replayMisses: number[] = [];
  try {
    for (const [index,[q,expected]] of replay.entries()) {
      const rows = await retrieveContentAwareness(db,{creatorId:'creator',text:q,
        previousPostId:refersToPreviousAwareness(q) ? previous : undefined});
      const actual = rows[0]?.postId;
      if (actual === expected) replayCorrect++;
      else replayMisses.push(index + 1);
      previous = actual;
    }
    for (const [q,expected] of holdout) {
      const rows = await retrieveContentAwareness(db,{creatorId:'creator',text:q});
      if (rows[0]?.postId === expected) holdoutCorrect++;
    }
  } finally {
    if (saved === undefined) delete process.env.GPOINT_CONTENT_VOYAGE_ENABLED;
    else process.env.GPOINT_CONTENT_VOYAGE_ENABLED = saved;
  }
  console.log('ENGLISH_OFFLINE_REPLAY',JSON.stringify({replayCorrect,replayTotal:replay.length,
    holdoutCorrect,holdoutTotal:holdout.length,replayMisses}));
  assert.ok(replayCorrect / replay.length >= .9);
  assert.ok(holdoutCorrect / holdout.length >= .9);
});
