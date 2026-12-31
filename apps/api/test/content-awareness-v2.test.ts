import test from 'node:test';
import assert from 'node:assert/strict';
import { awarenessSourceVersion, contentTrait, noPublicationTrait, retrieveContentAwareness, refersToPreviousAwareness } from '../src/content-awareness.js';

type Fixture = { post: string; media: string; kind: 'IMAGE' | 'VIDEO'; date: string; description: string };
const fixtures: Fixture[] = [
  { post:'old-video', media:'v1', kind:'VIDEO', date:'2026-12-01', description:'Person in black mini dress takes a mirror selfie with a hand in their hair.' },
  { post:'bed', media:'b1', kind:'IMAGE', date:'2026-12-03', description:'Woman with red hair takes a selfie on a bed in a white tank top and shorts.' },
  { post:'latest-video', media:'v2', kind:'VIDEO', date:'2026-12-04', description:'Person wears a blue jacket near a window.' },
  { post:'pink', media:'p1', kind:'IMAGE', date:'2026-12-05', description:'Person in pink lace bra and white ruffled skirt takes a mirror selfie.' },
  { post:'pink', media:'p2', kind:'IMAGE', date:'2026-12-05', description:'Woman in pink lace bra takes a mirror selfie with a phone on a tripod.' },
  { post:'pink', media:'p3', kind:'IMAGE', date:'2026-12-05', description:'Person in pink lace bra and white ruffled skirt takes a mirror selfie.' },
  { post:'kitchen', media:'k1', kind:'IMAGE', date:'2026-12-02', description:'Woman takes a kitchen selfie in a white cat-print camisole.' },
  { post:'black', media:'x1', kind:'IMAGE', date:'2026-12-02', description:'Woman takes a mirror selfie in a black spaghetti-strap top in a bedroom.' },
];
function database(input = fixtures) {
  const docs = input.map(x => ({
    postId:x.post, mediaAssetId:x.media, description:x.description, keywords:[],
    sourceVersion:awarenessSourceVersion(x.media,x.media),
    postMedia:{media:{id:x.media,kind:x.kind,status:'READY',creatorId:'creator',storageKey:x.media},
      post:{id:x.post,publishedAt:new Date(x.date)}}
  }));
  return { post: { findFirst: async ({where}: any) => {
    const kind = where.media?.some?.media?.kind;
    const latest = docs.filter(d => !kind || d.postMedia.media.kind === kind)
      .sort((a,b) => +b.postMedia.post.publishedAt - +a.postMedia.post.publishedAt)[0];
    return latest ? {id:latest.postId} : null;
  } }, contentAwareness:{findMany:async ({where}: any) => docs.filter(d => {
    if (where.creatorId !== 'creator') return false;
    if (where.postId && typeof where.postId === 'string' && d.postId !== where.postId) return false;
    if (where.postId?.in && !where.postId.in.includes(d.postId)) return false;
    const media = where.postMedia?.media;
    if (media?.kind && d.postMedia.media.kind !== media.kind) return false;
    if (where.OR && !where.OR.some((o:any) => o.postId ? o.postId === d.postId :
      o.description ? d.description.toLowerCase().includes(o.description.contains.toLowerCase()) :
      o.keywords ? false : false)) return false;
    return true;
  }).sort((a,b) => +b.postMedia.post.publishedAt - +a.postMedia.post.publishedAt) }} as never;
}

test('latest video selects video by publication date even when a newer image exists', async () => {
  const rows = await retrieveContentAwareness(database(), {creatorId:'creator',text:'¿Qué ropa llevabas en tu vídeo más reciente?'});
  assert.equal(rows[0]?.postId,'latest-video');
});
test('latest photo selects an image rather than the latest video', async () => {
  const rows = await retrieveContentAwareness(database(), {creatorId:'creator',text:'Show your latest photo'});
  assert.equal(rows[0]?.postId,'pink');
});
test('a follow-up retrieves every distinct safe media description of the confirmed post', async () => {
  const rows = await retrieveContentAwareness(database(), {creatorId:'creator',text:'What held the phone in that photo?',previousPostId:'pink'});
  const trait = contentTrait(rows)?.text ?? '';
  assert.match(trait,/ruffled skirt/);
  assert.match(trait,/tripod/);
  assert.equal((trait.match(/ruffled skirt/g) ?? []).length,1);
});
test('an explicit topic switch does not refer to an old publication', () => {
  assert.equal(refersToPreviousAwareness("Let's leave the photos aside. What music do you like?"),false);
});
test('possessive caption questions preserve the confirmed post and abstain without it', async () => {
  const questions = [
    'Can you quote its original caption and say what you cannot verify?',
    'What does its caption say?',
    'Что написано в её оригинальной подписи?',
    '¿Qué dice su descripción?'
  ];
  for (const text of questions) {
    assert.equal(refersToPreviousAwareness(text), true, text);
    const rows = await retrieveContentAwareness(database(), {creatorId:'creator',text,previousPostId:'bed'});
    assert.deepEqual([...new Set(rows.map(row => row.postId))], ['bed'], text);
    const absent = await retrieveContentAwareness(database(), {creatorId:'creator',text});
    assert.deepEqual(absent, [], text);
    assert.match(noPublicationTrait(text, absent)!.text, /No verified publication match/);
  }
  assert.equal(refersToPreviousAwareness('How is its battery life?'), false);
  assert.equal(refersToPreviousAwareness('Show your latest photo and its caption'), false);
});
test('elliptical caption and location questions keep the selected publication', async () => {
  for (const text of ['What does the caption say?', 'Where was the photo taken?']) {
    assert.equal(refersToPreviousAwareness(text), true);
    const rows = await retrieveContentAwareness(database(), {creatorId:'creator', text, previousPostId:'bed'});
    assert.deepEqual([...new Set(rows.map(row => row.postId))], ['bed']);
    assert.deepEqual(await retrieveContentAwareness(database(), {creatorId:'creator', text}), []);
  }
});
test('location and media questions receive specific evidence instructions', () => {
  const rows = [{postId:'bed', description:'Woman takes a selfie on a bed.', keywords:[], publishedAt:null, kind:'IMAGE', caption:'Hello'}];
  assert.match(contentTrait(rows, 'Where was it taken?')!.text, /geographic location/);
  assert.match(contentTrait(rows, 'Is it a photo or video?')!.text, /selected record kind/);
  assert.match(contentTrait(rows, 'What does the caption say?')!.text, /label any translation/);
  assert.match(noPublicationTrait('What does the caption say?', [])!.text, /earlier conversation/);
});
test('an explicit new content request overrides a vague pronoun', async () => {
  const rows = await retrieveContentAwareness(database(), {creatorId:'creator',text:'What is in your latest video?',previousPostId:'bed'});
  assert.equal(rows[0]?.postId,'latest-video');
});
test('an unindexed newest publication does not fall back to an older one', async () => {
  const db = { post:{findFirst:async ({where}:any) => {
    assert.equal(where.creatorId,'creator');
    assert.equal(where.status,'PUBLISHED');
    assert.equal(where.creator.profile.status,'APPROVED');
    assert.equal(where.media.some.media.kind,'VIDEO');
    assert.ok(where.OR);
    return {id:'new-unindexed'};
  }}, contentAwareness:{findMany:async ({where}:any) => {
    assert.equal(where.postMedia.post.id,'new-unindexed');
    return [];
  }}} as never;
  const q = 'What is in your latest video?';
  const rows = await retrieveContentAwareness(db,{creatorId:'creator',text:q,web:true});
  assert.deepEqual(rows,[]);
  assert.match(noPublicationTrait(q,rows)!.text,/does not establish that no publication exists/);
});
test('a video reference cannot reuse a previous image-only publication', async () => {
  const rows = await retrieveContentAwareness(database(), {creatorId:'creator',
    text:'What color was that video?', previousPostId:'bed'});
  assert.ok(rows.every(row => row.postId !== 'bed'));
});
test('latest reel requires a reel publication', async () => {
  const db = { post:{findFirst:async ({where}:any) => {
    assert.equal(where.isReel,true);
    assert.equal(where.media.some.media.kind,'VIDEO');
    return null;
  }}} as never;
  assert.deepEqual(await retrieveContentAwareness(db,{creatorId:'creator',text:'Show your latest reel'}),[]);
});

test('previous publication selects the requested type and keeps it for follow-ups in three languages', async () => {
  const posts = [
    {id:'older-video', kind:'VIDEO', day:1},
    {id:'previous-photo', kind:'IMAGE', day:2},
    {id:'anchor-video', kind:'VIDEO', day:3},
    {id:'newer-photo', kind:'IMAGE', day:4},
  ].map(p => ({...p, publishedAt:new Date(Date.UTC(2026, 11, p.day))}));
  const db = {
    post:{findFirst:async ({where}:any) => {
      if (where.id) return posts.find(p => p.id === where.id) ?? null;
      const [, media, dates] = where.AND;
      const kind = media.media?.some?.media?.kind;
      const anchor = dates.OR[0].publishedAt.lt;
      return posts.filter(p => p.publishedAt < anchor && (!kind || p.kind === kind))
        .sort((a,b) => +b.publishedAt - +a.publishedAt)[0] ?? null;
    }},
    contentAwareness:{findMany:async ({where}:any) => posts.filter(p =>
      (!where.postId || (typeof where.postId === 'string' ? p.id === where.postId : where.postId.in.includes(p.id))) &&
      (!where.postMedia?.post?.id || p.id === where.postMedia.post.id) &&
      (!where.postMedia?.media?.kind || p.kind === where.postMedia.media.kind)
    ).map(p => ({postId:p.id, mediaAssetId:p.id, description:'Woman takes a selfie in a white dress.',
      keywords:[], sourceVersion:awarenessSourceVersion(p.id,p.id),
      postMedia:{media:{id:p.id, kind:p.kind,status:'READY',creatorId:'creator',storageKey:p.id},
        post:{id:p.id,publishedAt:p.publishedAt,caption:'Caption',type:p.kind}}}))}
  } as never;
  const cases: [string,string][] = [
    ['What was the previous publication before that video?', 'previous-photo'],
    ['What was the previous photo before that video?', 'previous-photo'],
    ['What was the previous video before that photo?', 'older-video'],
    ['Предыдущая публикация перед этим видео', 'previous-photo'],
    ['Предыдущее фото перед этим видео', 'previous-photo'],
    ['Предыдущее видео перед этим фото', 'older-video'],
    ['La publicación anterior a ese vídeo', 'previous-photo'],
    ['La foto anterior a ese vídeo', 'previous-photo'],
    ['El vídeo anterior a esa foto', 'older-video'],
  ];
  for (const [text, expected] of cases) {
    const anchor = expected === 'older-video' ? 'previous-photo' : 'anchor-video';
    const rows = await retrieveContentAwareness(db, {creatorId:'creator',text,previousPostId:anchor});
    assert.equal(rows[0]?.postId, expected, text);
    for (const follow of ['What does the caption say?', 'Что написано под фото?', '¿Qué dice la descripción?']) {
      const next = await retrieveContentAwareness(db, {creatorId:'creator',text:follow,previousPostId:rows[0].postId});
      assert.equal(next[0]?.postId, expected, follow);
    }
  }
  assert.deepEqual(await retrieveContentAwareness(db, {creatorId:'creator',text:cases[0][0]}), []);
  assert.deepEqual(await retrieveContentAwareness(db, {
    creatorId:'creator',text:'Previous photo before that video',previousPostId:'older-video'
  }), []);
});
