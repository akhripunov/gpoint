// Local, provider-independent retrieval over English descriptions. Aliases help
// multilingual queries; every word in a description remains searchable.
const aliases: string[][] = [
  ['black','чёрный','черный','черном','чёрном','negro','negra'],
  ['white','белый','белая','белой','белом','белую','blanco','blanca'],
  ['red','красный','красная','красном','красной','rojo','roja'],
  ['pink','розовый','розовая','розовом','rosa'],
  ['cream','beige','кремовый','кремовым','бежевый','beige','crema'],
  ['blue','синий','синем','голубой','azul'],
  ['dress','платье','платья','платьем','платье','vestido'],
  ['top','shirt','camisole','tank','tee','майка','майке','майкой','топ','топе','топом','camiseta'],
  ['skirt','юбка','юбке','юбкой','юбки','falda'],
  ['shorts','шорты','шортах','шортами','pantalones cortos'],
  ['lace','кружево','кружевом','кружевным','кружевным','encaje'],
  ['ruffled','ruffle','оборками','volantes'],
  ['sleeveless','безрукавный','безрукавном','безрукавного','sin mangas'],
  ['strap','tirantes','бретели','бретельках'],
  ['hair','волосы','волос','волосами','pelo','cabello'],
  ['hand','рука','рукой','руку','mano'],
  ['watch','smartwatch','часы','часах','запястье','reloj','muñeca'],
  ['phone','mobile','мобильный','телефон','телефоне','мóvil','telefono'],
  ['tripod','штатив','штативе','trípode'],
  ['stand','подставка','подставке','soporte'],
  ['mirror','зеркало','зеркале','зеркальный','espejo'],
  ['selfie','селфи','autorretrato'],
  ['bed','кровать','кровати','кровати','cama'],
  ['bedroom','спальня','спальне','dormitorio'],
  ['couch','sofa','диван','диване','дивана','sofá','sillón'],
  ['kitchen','кухня','кухне','cocina'],
  ['cat','кот','кота','кошки','кошка','gato','gata'],
  ['dog','собака','собакой','собаки','perro','perra'],
  ['poster','постер','постеры','плакат','cartel'],
  ['window','окно','окна','окне','ventana'],
  ['beach','пляж','пляже','playa'],
  ['jacket','куртка','куртке','chaqueta'],
  ['jeans','джинсы','джинсах','vaqueros'],
  ['shoes','туфли','обувь','zapatos'],
  ['hat','шляпа','шляпе','sombrero'],
  ['glasses','очки','очках','gafas'],
  ['bag','сумка','сумке','bolso'],
  ['pool','бассейн','бассейне','piscina'],
  ['outside','outdoors','улица','улице','fuera'],
  ['sit','sitting','seated','сидит','сидишь','сидела','сидеть','sentada'],
  ['reclining','lying','лежишь','лежала','лежит','tumbada'],
];
// Strip Latin accents without changing Cyrillic letters such as й.
const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/ё/g, 'е')
  .replace(/\p{Script=Latin}[\p{M}]*/gu, ch => ch.normalize('NFD').replace(/\p{M}/gu, ''));
const words = (s: string) => normalize(s).match(/[\p{L}\p{N}]+/gu) ?? [];
const stop = new Set(('a an the and or of in on at to with for from is was were are be been being ' +
  'you your yours i my me it its this that one ones what which where how do did does ' +
  'photo picture image pic photos pictures video wearing wore wear dressed shown shows ' +
  'remember recall tell about there had have has please color colour free latest last recent ' +
  'на в во с со и или из у ты у тебя твой твоя что где какой какая какого как была был были ' +
  'это этом этой этот этого этому этими ней него том фото фотографии снимок снимке помнишь расскажи цвет последний последнем последняя ' +
  'el la los las un una unos unas de del en con y o que cual donde como tu te ti ese esa eso este esta estos estas ' +
  'recuerdas recuerda foto fotos imagen video llevabas llevas llevaste era eran estaba color ultimo ultima').split(/\s+/));
const canonical = new Map<string,string>();
for (const group of aliases) for (const phrase of group) {
  const tokens = words(phrase);
  if (tokens.length === 1) canonical.set(tokens[0], group[0]);
}
const phraseAliases = aliases.flatMap(g => g.filter(a => words(a).length > 1).map(a => [normalize(a), g[0]] as const));
function stem(s: string) {
  if (/^[a-z]+$/.test(s) && s.length > 4) {
    if (s.endsWith('ies')) return s.slice(0,-3)+'y';
    if (s.endsWith('s') && !s.endsWith('ss')) return s.slice(0,-1);
  }
  if (/^[а-я]+$/.test(s) && s.length > 5) return s.replace(/(?:иями|ами|ого|ому|ыми|ая|ое|ые|ый|ой|ом|ем|ым|ей|ую|е|а|ы|у)$/u,'');
  return s;
}
const stemAliases = new Map<string,string>();
for (const [word, term] of canonical) stemAliases.set(stem(word), term);
export function searchTerms(value: string): string[] {
  let text = normalize(value);
  const extra: string[] = [];
  for (const [phrase, term] of phraseAliases) if (text.includes(phrase)) {
    text = text.split(phrase).join(' ');
    extra.push(term);
  }
  return [...new Set([...extra, ...words(text).filter(w => !stop.has(w)).map(w =>
    canonical.get(w) ?? stemAliases.get(stem(w)) ?? stem(w)).filter(w => w.length > 1)])];
}
// Expand only the database candidate query; ranking still considers all words.
export function candidateTerms(value: string): string[] {
  const terms = searchTerms(value).slice(0,40);
  const expanded = [...terms];
  for (const group of aliases) if (terms.includes(group[0])) {
    for (const term of group) if (/^[a-z]{3,30}$/.test(term)) expanded.push(term);
  }
  return [...new Set(expanded)].filter(t => t.length >= 3).slice(0,100);
}
export type AwarenessDocument = {
  postId: string; description: string; keywords: string[]; publishedAt: Date | null;
};
export type RankedAwareness = AwarenessDocument & { score: number };
// Reciprocal rank fusion for the isolated hybrid comparison. The semantic
// branch supplies ranked post IDs; no provider or storage is opened here.
export function fuseAwarenessRanks(...lists: {postId:string}[][]): {postId:string; score:number}[] {
  const scores = new Map<string,number>();
  for (const list of lists) {
    const seen = new Set<string>();
    let rank = 0;
    for (const item of list) {
      if (seen.has(item.postId)) continue;
      seen.add(item.postId);
      rank++;
      scores.set(item.postId, (scores.get(item.postId) ?? 0) + 1 / (60 + rank));
    }
  }
  return [...scores].map(([postId,score]) => ({postId,score})).sort((a,b) => b.score-a.score);
}
// BM25 with document frequencies grouped by post. Multiple media in one post
// remain separate documents, then the best matching media represents the post.
export function rankAwareness(rows: AwarenessDocument[], text: string, previousPostId?: string): RankedAwareness[] {
  const query = searchTerms(text).slice(0,40);
  if (!query.length) return previousPostId ? rows.filter(r => r.postId === previousPostId).slice(0,3).map(r => ({...r,score:1})) : [];
  const docs = rows.map(row => ({row, terms:searchTerms(row.description + ' ' + row.keywords.join(' '))}));
  const posts = new Set(rows.map(r => r.postId));
  const avg = Math.max(1, docs.reduce((n,d) => n + d.terms.length,0) / Math.max(1,docs.length));
  const idf = (term: string) => {
    const df = new Set(docs.filter(d => d.terms.includes(term)).map(d => d.row.postId)).size;
    return Math.log(1 + (posts.size - df + .5) / (df + .5));
  };
  const weights = new Map(query.map(t => [t,idf(t)]));
  const total = [...weights.values()].reduce((a,b) => a+b,0);
  const colors = new Set(['black','white','red','pink','cream','blue','green','yellow','purple','brown','gray','grey']);
  const needsNonColor = query.some(t => !colors.has(t));
  const ranked = docs.map(({row,terms}) => {
    const hits = query.filter(t => terms.includes(t));
    const coverage = hits.reduce((n,t) => n + (weights.get(t) ?? 0),0) / Math.max(total,.001);
    const lengthNorm = 1.2 * (.25 + .75 * terms.length / avg);
    const score = hits.reduce((n,t) => n + (weights.get(t) ?? 0) * 2.2 / (1 + lengthNorm),0);
    return {...row,score: coverage >= .28 && hits.length && (!needsNonColor || hits.some(t => !colors.has(t))) ? score * (.5 + coverage) : 0};
  }).filter(r => r.score > 0).sort((a,b) => b.score-a.score ||
    (b.publishedAt?.getTime() ?? 0)-(a.publishedAt?.getTime() ?? 0) || a.postId.localeCompare(b.postId));
  const unique = ranked.filter((r,i,all) => all.findIndex(x => x.postId === r.postId) === i);
  const prior = previousPostId ? unique.find(r => r.postId === previousPostId) : undefined;
  if (prior) {
    const priorTerms = new Set(searchTerms(prior.description + ' ' + prior.keywords.join(' ')));
    if (query.every(t => priorTerms.has(t))) {
      return [prior, ...unique.filter(r => r.postId !== previousPostId)].slice(0,3);
    }
  }
  // Follow-ups may refer to a post without repeating its identifying facts.
  const followupDetails = new Set(['background','detail','details','location','happened','doing','happening']);
  if (previousPostId && !unique.length && query.every(t => followupDetails.has(t))) {
    const prev = rows.find(r => r.postId === previousPostId);
    if (prev) return [{...prev,score:1}];
  }
  return unique.slice(0,3);
}
