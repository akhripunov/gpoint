import { createHash } from 'node:crypto';
import type { PrismaClient, Prisma } from '@prisma/client';
import { webVisiblePost, telegramMediaPost } from './telegram-publication-visibility.js';

export const AWARENESS_VERSION = 'deepseek-visual-v1';
export type VisualDescription = { mediaId: string; description: string; keywords: string[] };
// Normalize harmless JSON formatting differences only for optional descriptions.
// Safety decisions and their media partitions still use the strict validator.
function normalizeVisualItem(item: unknown): Record<string, unknown> | null {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const { mediaId, description, keywords } = item as Record<string, unknown>;
  const normalizeText = (s: string) => s.normalize('NFKC').replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\u00a0/g, ' ').trim();
  return {
    mediaId: typeof mediaId === 'number' && Number.isSafeInteger(mediaId) && mediaId >= 0 ? String(mediaId) : mediaId,
    description: typeof description === 'string' ? normalizeText(description) : description,
    keywords: Array.isArray(keywords) ? keywords.map(k => typeof k === 'string' ? normalizeText(k) : k) : keywords
  };
}
const validDescription = (s: unknown): s is string => typeof s === 'string' && /^[a-zA-Z0-9 ,.'":;!?()-]{1,400}$/.test(s);
// Structural diagnostics only. Never retain provider text or media in the ledger.
export function visualDescriptionIssues(value: unknown, ids: readonly string[]): Record<string, number> {
  const issues: Record<string, number> = {};
  const add = (code: string) => { issues[code] = (issues[code] ?? 0) + 1; };
  if (!Array.isArray(value)) { add('descriptions-not-array'); return issues; }
  const seen = new Set<string>();
  for (const raw of value) {
    const item = normalizeVisualItem(raw);
    if (!item) { add('description-not-object'); continue; }
    const { mediaId, description, keywords } = item;
    if (typeof mediaId !== 'string' || !ids.includes(mediaId)) { add('unknown-media-id'); continue; }
    if (seen.has(mediaId)) { add('duplicate-media-id'); continue; }
    if (!parseVisualDescriptions([item], [mediaId]).length) {
      if (!validDescription(description)) add('invalid-description');
      if (!Array.isArray(keywords) || keywords.length > 20 || keywords.some(k => typeof k !== 'string' || !/^[a-zA-Z][a-zA-Z -]{0,39}$/.test(k))) add('invalid-keywords');
      continue;
    }
    seen.add(mediaId);
  }
  for (const id of ids) if (!seen.has(id)) add('missing-valid-media-description');
  return issues;
}
export function parseVisualDescriptions(value: unknown, ids: readonly string[]): VisualDescription[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: VisualDescription[] = [];
  for (const raw of value) {
    const item = normalizeVisualItem(raw);
    if (!item) continue;
    const { mediaId, description, keywords } = item;
    if (typeof mediaId !== 'string' || !ids.includes(mediaId) || seen.has(mediaId)
      || !validDescription(description)
      || !Array.isArray(keywords) || keywords.length > 20
      || keywords.some(k => typeof k !== 'string' || !/^[a-zA-Z][a-zA-Z -]{0,39}$/.test(k))) continue;
    seen.add(mediaId);
    result.push({ mediaId, description: description.trim(), keywords: [...new Set<string>(keywords.map(k => k.toLowerCase().trim()))] });
  }
  return result;
}
export function awarenessSourceVersion(assetId: string, storageKey: string) {
  return createHash('sha256').update(JSON.stringify([assetId, storageKey])).digest('hex');
}

// For a separately authorized backfill of precomputed descriptions only. No provider
// calls, media writes or publication changes. Never overwrite an existing description.
export async function insertPrecomputedAwareness(db: Prisma.TransactionClient, input: {
  creatorId: string; postId: string; mediaAssetId: string; sourceVersion: string;
  description: string; keywords: string[]; analyzerVersion: string;
}) {
  const parsed = parseVisualDescriptions([{ mediaId: input.mediaAssetId, description: input.description,
    keywords: input.keywords }], [input.mediaAssetId])[0];
  if (!parsed || !/^[a-zA-Z0-9._-]{1,80}$/.test(input.analyzerVersion)) return false;
  const media = await db.postMedia.findFirst({ where: { postId: input.postId, mediaAssetId: input.mediaAssetId,
    post: { creatorId: input.creatorId, status: 'PUBLISHED', creator: { profile: { status: 'APPROVED' } } },
    media: { creatorId: input.creatorId, status: 'READY' } }, include: { media: true } });
  if (!media || awarenessSourceVersion(input.mediaAssetId, media.media.storageKey) !== input.sourceVersion) return false;
  const result = await db.contentAwareness.createMany({ data: [{ ...input, description: parsed.description,
    keywords: [...new Set([...parsed.keywords, ...terms(parsed.description)])] }], skipDuplicates: true });
  return result.count === 1;
}
// Only these factual terms can enter the system prompt. Imported free text never does.
const vocabulary: Record<string, string[]> = {
  dress: ['dress','платье','платьев','платья','vestido','robe'],
  white: ['white','белый','белая','белое','белом','белую','белые','blanco','blanche'],
  black: ['black','черный','чёрный','черное','чёрном','черном','черная','чёрная','negro','noir'],
  red: ['red','красный','красная','красном','красное','rojo','rouge'],
  blue: ['blue','синий','синем','синее','голубом','azul','bleu'],
  pink: ['pink','розовый','розовом','розовое','rosa','rose'],
  shirt: ['shirt','рубашка','рубашке','футболка','футболке','camisa','chemise'],
  jeans: ['jeans','джинсы','джинсах','vaqueros'],
  swimsuit: ['swimsuit','bikini','купальник','купальнике','bañador'],
  skirt: ['skirt','юбка','юбке','falda'],
  shoes: ['shoes','heels','туфли','обувь','zapatos'],
  hat: ['hat','шляпа','шляпе','sombrero'],
  glasses: ['glasses','очки','очках','gafas'],
  bag: ['bag','сумка','сумке','bolso'],
  sunset: ['sunset','закат','закате','atardecer'],
  pool: ['pool','бассейн','бассейне','piscina'],
  jacket: ['jacket','куртка','куртке','chaqueta'],
  sea: ['sea','море','моря','морем','mar','mer'],
  beach: ['beach','пляж','пляже','пляжа','playa','plage'],
  terrace: ['terrace','терраса','террасе','terraza'],
  room: ['room','комната','комнате','habitación'],
  mirror: ['mirror','зеркало','зеркале','espejo'],
  city: ['city','город','городе','ciudad'],
  outdoors: ['outdoors','улица','улице','outside'],
  dancing: ['dancing','dance','танец','танцует','танцую','танцы','baile'],
  sitting: ['sitting','сидит','сижу','sentada'],
  standing: ['standing','стоит','стою'],
  photo: ['photo','picture','фото','фотографии','снимке','foto'],
  video: ['video','reel','видео','рилс','ролик','vídeo'],
};
const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}]+/gu) ?? []);
function terms(s: string) {
  const tokens = words(s);
  return Object.entries(vocabulary).filter(([, aliases]) => aliases.some(a => tokens.has(a))).map(([term]) => term);
}
export function awarenessTerms(s: string) { return terms(s); }
export function refersToPreviousAwareness(text: string) {
  return /(?:^|[^\p{L}])(?:that|those|it|same|this|это|этого|этому|этом|этой|эту|этот|ней|него|нём|нем)(?=$|[^\p{L}])/iu.test(text)
    && !/(?:\b(?:latest|last|recent)\b|последн[\p{L}]*|20\d\d-\d\d-\d\d)/iu.test(text);
}
export function contentTrait(rows: { description: string; keywords: string[]; publishedAt: Date | null; postId: string }[]) {
  const lines = rows.slice(0, 3).map(r => {
    const facts = terms(r.description + ' ' + r.keywords.join(' '));
    if (!facts.length) return '';
    const date = r.publishedAt && Number.isFinite(r.publishedAt.getTime()) ? r.publishedAt.toISOString().slice(0,10) : 'unknown';
    return `Published ${date}: ${facts.join(', ')}`;
  }).filter(Boolean);
  if (!lines.length) return undefined;
  return { tag: 'gpoint_content_context', text: 'Facts from this creator’s published media, for reference only. Do not infer unknown details or present past scenes as current. ' + lines.join(' | ') };
}

export async function retrieveContentAwareness(db: PrismaClient, input: {
  creatorId: string; text: string; postId?: string; previousPostId?: string; web?: boolean;
}) {
  const query = terms(input.text).filter(t => t !== 'photo' && t !== 'video');
  const latest = /\b(latest|last|recent)\b|последн[\p{L}]*/iu.test(input.text);
  const date = input.text.match(/\b(20\d\d-\d\d-\d\d)\b/)?.[1];
  if (!input.postId && !input.previousPostId && !query.length && !latest && !date) return [];
  if (date && (!Number.isFinite(Date.parse(date)) || new Date(date+'T00:00:00Z').toISOString().slice(0,10) !== date)) return [];
  const where: Prisma.ContentAwarenessWhereInput = {
    creatorId: input.creatorId,
    postMedia: { post: { creatorId: input.creatorId, status: 'PUBLISHED',
      creator: { profile: { status: 'APPROVED' } }, ...(input.web ? webVisiblePost : telegramMediaPost),
      ...(input.postId ? { id: input.postId } : input.previousPostId ? { id: input.previousPostId } : {}),
      ...(date ? { publishedAt: { gte: new Date(date+'T00:00:00Z'), lt: new Date(new Date(date+'T00:00:00Z').getTime()+86400000) } } : {})
    } }
  };
  // Filter in PostgreSQL before ranking. A recent request without specific facts uses the newest post.
  if (query.length && !input.postId && !input.previousPostId) where.keywords = { hasEvery: query };
  const rows = await db.contentAwareness.findMany({ where, take: 30,
    orderBy: [{ postMedia: { post: { publishedAt: 'desc' } } }, { postId: 'desc' }],
    include: { postMedia: { include: { media: true, post: true } } } });
  return rows.filter(r => (!query.length || input.postId || input.previousPostId || query.every(t => terms(r.description+' '+r.keywords.join(' ')).includes(t))) && r.postMedia.media.status === 'READY' && r.postMedia.media.creatorId === input.creatorId
    && r.sourceVersion === awarenessSourceVersion(r.mediaAssetId, r.postMedia.media.storageKey))
    .sort((a,b) => query.filter(t => terms(b.description+' '+b.keywords.join(' ')).includes(t)).length -
      query.filter(t => terms(a.description+' '+a.keywords.join(' ')).includes(t)).length)
    .filter((r, i, all) => all.findIndex(x => x.postId === r.postId) === i).slice(0,3)
    .map(r => ({ postId: r.postId, description: r.description, keywords: r.keywords, publishedAt: r.postMedia.post.publishedAt }));
}
