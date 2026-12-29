/**
 * Offline comparison. Supply an owner-authorized local corpus and previously
 * obtained Voyage responses. This script makes no network or database calls.
 * Run with tsx: tsx test/content-awareness-search.benchmark.mjs corpus docs-vectors query-vectors
 */
import fs from 'node:fs';
import { awarenessTerms, refersToPreviousAwareness } from '../src/content-awareness.ts';
import { rankAwareness, fuseAwarenessRanks } from '../src/content-awareness-search.ts';

const [corpusPath, documentsPath, queriesPath] = process.argv.slice(2);
if (!corpusPath || !documentsPath || !queriesPath) throw Error('Expected corpus and two vector files');
const read = path => JSON.parse(fs.readFileSync(path, 'utf8'));
const corpus = read(corpusPath);
const documents = read(documentsPath).data.sort((a,b) => a.index-b.index);
const queries = read(queriesPath).data.sort((a,b) => a.index-b.index);
const items = [...corpus.queries, ...corpus.ambiguous];
if (documents.length !== corpus.docs.length || queries.length !== items.length) throw Error('Vector count mismatch');
const docs = corpus.docs.map(d => ({...d,postId:d.post,publishedAt:null}));
const distinct = list => list.filter((x,i,all) => all.findIndex(y => y.postId === x.postId) === i);
function cosine(a,b) {
  if (a.length !== b.length || !a.length) throw Error('Vector dimension mismatch');
  return a.reduce((s,x,i) => s+x*b[i],0)/(Math.hypot(...a)*Math.hypot(...b));
}
function baseline(text,previous) {
  const terms = awarenessTerms(text).filter(t => t !== 'photo' && t !== 'video');
  const prior = refersToPreviousAwareness(text) ? previous : null;
  if (!prior && !terms.length && !/\b(latest|last|recent)\b|последн/iu.test(text)) return [];
  return distinct(docs.filter(d => prior ? d.postId === prior : terms.every(t => d.keywords.includes(t)))
    .filter(d => prior || terms.every(t => awarenessTerms(d.description+' '+d.keywords.join(' ')).includes(t))));
}
let previousBaseline, previousText;
const results = items.map((item,i) => {
  // Holdout and negative examples are independent turns, not a conversation.
  if (item.split !== 'previous') previousBaseline = previousText = undefined;
  const start = performance.now();
  const text = rankAwareness(docs,item.q,refersToPreviousAwareness(item.q) ? previousText : undefined);
  const localMs = performance.now()-start;
  const old = baseline(item.q,previousBaseline);
  const semantic = distinct(docs.map((d,j) => ({postId:d.postId,score:cosine(queries[i].embedding,documents[j].embedding)}))
    .sort((a,b) => b.score-a.score));
  const hybrid = fuseAwarenessRanks(text,semantic);
  if (old.length) previousBaseline=old[0].postId;
  if (text.length) previousText=text[0].postId;
  return {...item,localMs,old:old.slice(0,3).map(d=>d.postId),text:text.map(d=>d.postId),
    voyage:semantic.slice(0,3).map(d=>d.postId),hybrid:hybrid.slice(0,3).map(d=>d.postId)};
});
const summary = {};
for (const split of ['previous','holdout','ambiguous']) {
  const rows = results.filter(r => (r.split || 'ambiguous') === split);
  summary[split] = {n:rows.length};
  for (const method of ['old','text','voyage','hybrid']) {
    summary[split][method] = {
      top1:rows.filter(r => r.expected && r[method][0] === r.expected).length,
      top3:rows.filter(r => r.expected && r[method].includes(r.expected)).length,
      returned:rows.filter(r => r[method].length).length
    };
  }
}
const times = results.map(r => r.localMs).sort((a,b) => a-b);
summary.localTextMs = {median:times[Math.floor(times.length/2)],p95:times[Math.floor(times.length*.95)]};
console.log(JSON.stringify(summary,null,2));
