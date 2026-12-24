import test from 'node:test';
import assert from 'node:assert/strict';
import { rankForYouCandidates } from '../src/feed-ranking.js';
import { boundedAffinity, diversifyCandidates, PERSONALIZATION_EVENT_WEIGHTS, personalizedScore, recencyDecay } from '../src/discovery-ranking.js';

const now = Date.parse('2026-12-24T12:00:00Z');
const candidates = [
  { id: 'a', tagsJson: '["fashion","art"]', globalScore: 8, impressions: 3, opens: 0, eventMultiplicity: 3, events: [{eventType:'POST_OPEN',createdAt:new Date(now-86400000)}, {eventType:'LIKE',createdAt:new Date(now)}] },
  { id: 'b', tagsJson: '["art"]', globalScore: 7, impressions: 0, opens: 1, eventMultiplicity: 2, events: [{eventType:'REEL_COMPLETE',createdAt:new Date(now-1000)}] },
  { id: 'c', tagsJson: '["music"]', globalScore: 8, impressions: 0, opens: 0, eventMultiplicity: 1, events: [] },
  { id: 'blocked', tagsJson: '["art"]', globalScore: 100, impressions: 0, opens: 0, eventMultiplicity: 4, events: [{eventType:'LIKE',createdAt:new Date(now)}] },
];
function legacy(input: typeof candidates, blocked: Set<string>) {
  const eligible = input.filter(c => !blocked.has(c.id)).map(c => ({...c, events: Array.from({length:c.eventMultiplicity}, () => c.events.map(e => ({...e}))).flat()}));
  const tags = (s:string) => JSON.parse(s) as string[];
  const tagWeights = new Map<string,number>();
  for (const event of eligible.flatMap(c => c.events)) {
    const creator = eligible.find(c => c.events.some(e => e === event));
    if (!creator) continue;
    for (const tag of tags(creator.tagsJson)) tagWeights.set(tag, (tagWeights.get(tag) ?? 0) + (PERSONALIZATION_EVENT_WEIGHTS[event.eventType] ?? 0) * recencyDecay((now-event.createdAt.getTime()) / 86400000));
  }
  const ranked = eligible.map(c => {
    const affinity = boundedAffinity(c.events.reduce((sum,e) => sum + (PERSONALIZATION_EVENT_WEIGHTS[e.eventType] ?? 0) * recencyDecay((now-e.createdAt.getTime()) / 86400000),0));
    const tagAffinity = Math.min(4,tags(c.tagsJson).reduce((sum,t) => sum + (tagWeights.get(t) ?? 0)*0.1,0));
    const seenPenalty = c.impressions >= 3 && c.opens === 0 ? Math.min(4,c.impressions*0.25) : 0;
    return {...c,score:personalizedScore(c.globalScore,affinity,tagAffinity,seenPenalty,affinity < 1 ? 2 : 0)};
  }).sort((a,b) => b.score-a.score || a.id.localeCompare(b.id));
  return diversifyCandidates(ranked.map(c => ({...c,creatorId:c.id,tags:tags(c.tagsJson)})));
}
test('compressed event multiplicity preserves legacy scores and order', () => {
  const expected=legacy(candidates,new Set(['blocked']));
  const actual=rankForYouCandidates(candidates,new Set(['blocked']),new Set(),now);
  assert.deepEqual(actual.map(c=>c.id),expected.map(c=>c.id));
  for (let i=0;i<actual.length;i++) assert.ok(Math.abs(actual[i].score-expected[i].score)<1e-10);
});

test('limited diversification has the identical prefix of full ranking', () => {
  const values=Array.from({length:200},(_,i)=>({id:String(i),creatorId:String(i),tags:['tag'+i%4],score:200-i}));
  assert.deepEqual(diversifyCandidates(values,5,51),diversifyCandidates(values).slice(0,51));
});
