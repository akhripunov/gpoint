// Offline only. Inputs are owner-authorized local corpus and captured embeddings.
import fs from 'node:fs';
import { rankAwareness, lexicalEvidence, selectSemanticPosts, fuseAwarenessRanks, candidateTerms, needsSemanticLookup, exactLexicalMatch } from '../src/content-awareness-search.ts';
const [corpusPath, docsPath, queriesPath] = process.argv.slice(2);
if (!corpusPath || !docsPath || !queriesPath) throw Error('Expected corpus and captured vector files');
const read = p => JSON.parse(fs.readFileSync(p,'utf8'));
const corpus = read(corpusPath), docs = read(docsPath).data.sort((a,b)=>a.index-b.index);
const vectors = read(queriesPath).data.sort((a,b)=>a.index-b.index);
const queries = [...corpus.queries,...corpus.ambiguous];
if (docs.length !== corpus.docs.length || vectors.length !== queries.length) throw Error('Vector count mismatch');
const rows = corpus.docs.map(d=>({...d,postId:d.post,publishedAt:null}));
function cosine(a,b) {
  if (a.length !== b.length || !a.length) throw Error('Invalid vector');
  return a.reduce((s,x,i)=>s+x*b[i],0)/(Math.hypot(...a)*Math.hypot(...b));
}
const results = queries.map((q,i)=>{
  const t=performance.now();
  const terms=candidateTerms(q.q);
  const candidates=rows.filter(r=>terms.some(t=>r.keywords.includes(t) || r.description.toLowerCase().includes(t)));
  const lexical=rankAwareness(candidates,q.q).filter(r=>lexicalEvidence(r.description,r.keywords,q.q));
  const semantic=needsSemanticLookup(q.q) && !exactLexicalMatch(lexical,q.q) ? selectSemanticPosts(rows.map((r,j)=>({postId:r.postId,mediaAssetId:String(j),
    similarity:cosine(vectors[i].embedding,docs[j].embedding)}))) : [];
  const hybrid=fuseAwarenessRanks(semantic,lexical).slice(0,3);
  return {...q, text:lexical.map(r=>r.postId), voyage:semantic.map(r=>r.postId),
    hybrid:hybrid.map(r=>r.postId),ms:performance.now()-t};
});
const out={};
for(const split of [...new Set(results.map(r=>r.split ?? 'ambiguous'))]) {
  const part=results.filter(r=>(r.split ?? 'ambiguous')===split);
  out[split]={n:part.length};
  for(const method of ['text','voyage','hybrid']) out[split][method]={
    top1:part.filter(r=>r.expected && r[method][0]===r.expected).length,
    top3:part.filter(r=>r.expected && r[method].includes(r.expected)).length,
    falsePositive:part.filter(r=>!r.expected && r[method].length).length};
}
const times=results.map(r=>r.ms).sort((a,b)=>a-b);
out.localCombinedMs={median:times[Math.floor(times.length/2)],p95:times[Math.floor(times.length*.95)]};
console.log(JSON.stringify(out,null,2));
