// Synthetic CPU-only comparison of the historical expanded-event loop and the compressed ranking.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { rankForYouCandidates } from '../src/feed-ranking.js';
import { boundedAffinity, diversifyCandidates, PERSONALIZATION_EVENT_WEIGHTS, personalizedScore, recencyDecay } from '../src/discovery-ranking.js';

const now=Date.now();
for (const count of [10,100,457]) {
  const candidates=Array.from({length:4},(_,i)=>({id:String(i),tagsJson:'["fashion","art"]',globalScore:8-i,
    impressions:0,opens:1,eventMultiplicity:205,events:Array.from({length:Math.floor(count/4)+(i<count%4?1:0)},
      (_,j)=>({eventType:j%2?'LIKE':'POST_OPEN',createdAt:new Date(now-j*60000)}))}));
  const expanded=candidates.map(c=>({...c,events:Array.from({length:c.eventMultiplicity},()=>c.events.map(e=>({...e}))).flat()}));
  const start=performance.now(), weights=new Map<string,number>();
  for(const event of expanded.flatMap(c=>c.events)) {
    const creator=expanded.find(c=>c.events.some(e=>e===event));
    if(!creator) continue;
    for(const tag of JSON.parse(creator.tagsJson) as string[]) weights.set(tag,(weights.get(tag)??0)+(PERSONALIZATION_EVENT_WEIGHTS[event.eventType]??0)*recencyDecay((now-event.createdAt.getTime())/86400000));
  }
  const ranked=expanded.map(c=>{
    const affinity=boundedAffinity(c.events.reduce((sum,e)=>sum+(PERSONALIZATION_EVENT_WEIGHTS[e.eventType]??0)*recencyDecay((now-e.createdAt.getTime())/86400000),0));
    const tags=JSON.parse(c.tagsJson) as string[];
    const tagAffinity=Math.min(4,tags.reduce((sum,t)=>sum+(weights.get(t)??0)*.1,0));
    return {...c,creatorId:c.id,tags,score:personalizedScore(c.globalScore,affinity,tagAffinity,0,affinity<1?2:0)};
  }).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
  const legacy=diversifyCandidates(ranked);
  const oldMs=performance.now()-start, next=performance.now();
  const actual=rankForYouCandidates(candidates,new Set(),new Set(),now);
  const newMs=performance.now()-next;
  assert.deepEqual(actual.map(c=>c.id),legacy.map(c=>c.id));
  for(let i=0;i<actual.length;i++) assert.ok(Math.abs(actual[i].score-legacy[i].score)<1e-8);
  console.log(JSON.stringify({user_events:count,expanded_events:count*205,before_ms:Math.round(oldMs),after_ms:Math.round(newMs*100)/100}));
}
