import { createHash, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { awarenessSourceVersion, safeVisualDescription } from './content-awareness.js';

export const CONTENT_EMBEDDING_MODEL = 'voyage-4-lite';
export const CONTENT_EMBEDDING_DIMENSIONS = 512;
export type VoyagePolicy = { key: string; microUsdPerMillion: number };
// The rate is used for reporting only. There is no per-feature spending cap.
export const DEFAULT_MICRO_USD_PER_MILLION = 20_000;
export function contentVoyagePolicy(env: NodeJS.ProcessEnv = process.env): VoyagePolicy | null {
  const configuredRate = env.GPOINT_CONTENT_VOYAGE_MICROUSD_PER_MILLION;
  const rate = configuredRate === undefined ? DEFAULT_MICRO_USD_PER_MILLION :
    (/^[1-9]\d{0,8}$/.test(configuredRate) ? Number(configuredRate) : 0);
  const key = env.GPOINT_CONTENT_VOYAGE_API_KEY?.trim();
  return env.GPOINT_CONTENT_VOYAGE_ENABLED === 'true' &&
    env.GPOINT_CONTENT_VOYAGE_PRIVACY_CONFIRMED === 'true' && key && rate
    ? { key, microUsdPerMillion: rate } : null;
}
// Voyage reports tokens, not an invoice amount. Store the list-price estimate
// in nanodollars so small calls do not round up to a microdollar each.
export function usageEstimateNanoUsd(tokens: number, microUsdPerMillion: number): bigint {
  if (!Number.isSafeInteger(tokens) || tokens < 0 ||
      !Number.isSafeInteger(microUsdPerMillion) || microUsdPerMillion < 1)
    throw new Error('INVALID_CONTENT_USAGE');
  return (BigInt(tokens) * BigInt(microUsdPerMillion) + 999n) / 1000n;
}
export function vectorLiteral(values: unknown): string {
  if (!Array.isArray(values) || values.length !== CONTENT_EMBEDDING_DIMENSIONS ||
      values.some(x => typeof x !== 'number' || !Number.isFinite(x)) ||
      !values.some(x => x !== 0)) throw new Error('INVALID_CONTENT_VECTOR');
  return '[' + values.join(',') + ']';
}
// Only the current search text is sent. No history, creator ID, user ID, or
// source URL is included. Redaction reduces exposure but cannot guarantee PII
// removal from free text; provider processing approval remains mandatory.
// Do not send likely sensitive requests even after identifier redaction.
// This is a conservative filter, not a guarantee of anonymization.
export function sensitiveContentQuery(text: string) {
  return /\b(?:password|passcode|passport|credit card|bank account|medical record|social security|private address|secret key|api key|seed phrase|contraseña|pasaporte|tarjeta bancaria)\b|(?:парол[ьяюеи]*|паспорт[а-яё]*|банковск[а-яё]*\s+карт[а-яё]*|адрес[а-яё]*\s+проживан[а-яё]*|медицинск[а-яё]*\s+карт[а-яё]*|секретн[а-яё]*\s+ключ[а-яё]*)/iu.test(text);
}
export function minimizeContentQuery(text: string): string {
  return text.replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
    .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/giu, ' ')
    .replace(/@[\p{L}\p{N}_]+/gu, ' ').replace(/\+?\d[\d\s().-]{5,}\d/g, ' ')
    .replace(/\d+/g, ' ').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 320);
}
export function queryCacheKey(text: string) {
  return createHash('sha256').update(CONTENT_EMBEDDING_MODEL + '\0' + text).digest('hex');
}
// Record an attempt before sending. An interrupted or unreported request
// remains unconfirmed for invoice reconciliation; it never creates a cap.
async function recordAttempt(db: PrismaClient, kind: 'query' | 'document') {
  const rows = await db.$queryRaw<{ day: Date }[]> `
    INSERT INTO "ContentAwarenessEmbeddingUsage" ("day", "kind", "requests", "unconfirmedRequests")
    VALUES ((CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date, ${kind}, 1, 1)
    ON CONFLICT ("day", "kind") DO UPDATE SET
      "requests" = "ContentAwarenessEmbeddingUsage"."requests" + 1,
      "unconfirmedRequests" = "ContentAwarenessEmbeddingUsage"."unconfirmedRequests" + 1
    RETURNING "day"`;
  if (!rows[0]?.day) throw new Error('CONTENT_USAGE_DATE_UNAVAILABLE');
  return rows[0].day;
}
async function recordUsage(db: PrismaClient, day: Date, kind: 'query' | 'document', tokens: number, rate: number) {
  const cost = usageEstimateNanoUsd(tokens, rate);
  await db.$executeRaw`
    UPDATE "ContentAwarenessEmbeddingUsage" SET
      "unconfirmedRequests" = "unconfirmedRequests" - 1,
      "reportedTokens" = "reportedTokens" + ${BigInt(tokens)},
      "estimatedNanoUsd" = "estimatedNanoUsd" + ${cost}
    WHERE "day" = ${day}::date AND "kind" = ${kind} AND "unconfirmedRequests" > 0`;
}
async function embed(db: PrismaClient, policy: VoyagePolicy, inputs: string[], type: 'query' | 'document') {
  if (!inputs.length || inputs.length > 8 || inputs.some(x => !x || Buffer.byteLength(x) > 2048)) return null;
  const day = await recordAttempt(db, type);
  const response = await fetch('https://api.voyageai.com/v1/embeddings', {
    method: 'POST', headers: { authorization: 'Bearer ' + policy.key, 'content-type': 'application/json' },
    redirect: 'error', body: JSON.stringify({ model: CONTENT_EMBEDDING_MODEL, input: inputs, input_type: type,
      output_dimension: CONTENT_EMBEDDING_DIMENSIONS }), signal: AbortSignal.timeout(type === 'query' ? 1500 : 8000)
  });
  if (!response.ok) return null;
  const body = await response.json() as { data?: { index: number; embedding: unknown }[]; usage?: { total_tokens?: number } };
  const tokens = body.usage?.total_tokens;
  if (typeof tokens === 'number' && Number.isSafeInteger(tokens) && tokens >= 0)
    await recordUsage(db, day, type, tokens, policy.microUsdPerMillion);
  if (!Array.isArray(body.data) || body.data.length !== inputs.length) return null;
  const sorted = [...body.data].sort((a,b) => a.index-b.index);
  if (sorted.some((x,i) => x.index !== i)) return null;
  return sorted.map(x => vectorLiteral(x.embedding));
}
const cache = new Map<string, { expires: number; value: Promise<string | null> }>();
export async function embedContentQuery(db: PrismaClient, text: string): Promise<string | null> {
  const policy = contentVoyagePolicy();
  if (!policy || sensitiveContentQuery(text)) return null;
  const query = minimizeContentQuery(text);
  if (query.length < 4) return null;
  const key = queryCacheKey(query), existing = cache.get(key);
  if (existing && existing.expires > Date.now()) return existing.value;
  if (cache.size >= 256) cache.delete(cache.keys().next().value!);
  const value = embed(db, policy, [query], 'query').then(v => v?.[0] ?? null).catch(() => null);
  cache.set(key, { expires: Date.now() + 60_000, value });
  return value;
}

// One durable lease per source row. Fingerprints include the embedded description, owner and
// model identity. Metadata-only changes do not reindex a description.
const fingerprint = `md5(jsonb_build_array(a.description, a."creatorId", 'voyage-4-lite', 512)::text)`;
export async function indexContentAwarenessTick(db: PrismaClient): Promise<void> {
  const policy = contentVoyagePolicy();
  if (!policy) return;
  const token = randomUUID();
  const rows = await db.$queryRawUnsafe<{postId:string; mediaAssetId:string; description:string;
    sourceVersion:string; storageKey:string; creatorId:string; mediaCreatorId:string; fingerprint:string}[]>(`
    WITH candidates AS (
      SELECT a.*, m."storageKey", m."creatorId" AS "mediaCreatorId", e.fingerprint AS fp
      FROM "ContentAwarenessEmbedding" e JOIN "ContentAwareness" a
        USING ("postId","mediaAssetId")
      JOIN "Post" p ON p.id=a."postId" AND p."creatorId"=a."creatorId" AND p.status='PUBLISHED'
      JOIN "CreatorProfile" c ON c."creatorId"=a."creatorId" AND c.status='APPROVED'
      JOIN "MediaAsset" m ON m.id=a."mediaAssetId" AND m.status='READY'
      WHERE e.embedding IS NULL AND e.fingerprint=${fingerprint}
        AND (e."leaseUntil" IS NULL OR e."leaseUntil" < CURRENT_TIMESTAMP)
        AND (e."retryAfter" IS NULL OR e."retryAfter" < CURRENT_TIMESTAMP)
      ORDER BY e."postId", e."mediaAssetId" LIMIT 8 FOR UPDATE OF e SKIP LOCKED
    ), claimed AS (
      UPDATE "ContentAwarenessEmbedding" e SET "leaseToken"=$1,
        "leaseUntil"=CURRENT_TIMESTAMP + interval '2 minutes'
      FROM candidates x WHERE e."postId"=x."postId" AND e."mediaAssetId"=x."mediaAssetId"
      RETURNING e."postId",e."mediaAssetId"
    )
    SELECT x."postId",x."mediaAssetId",x.description,x."sourceVersion",x."storageKey",
      x."creatorId",x."mediaCreatorId",x.fp AS fingerprint FROM candidates x
      JOIN claimed c USING ("postId","mediaAssetId")`, token);
  const valid = rows.filter(r => r.creatorId === r.mediaCreatorId &&
    r.sourceVersion === awarenessSourceVersion(r.mediaAssetId, r.storageKey) &&
    safeVisualDescription(r.description));
  let vectors: string[] | null = null;
  try {
    if (valid.length) vectors = await embed(db, policy, valid.map(r => safeVisualDescription(r.description)!), 'document');
  } finally {
    for (const row of rows) {
      const i = valid.indexOf(row), vector = i >= 0 ? vectors?.[i] : undefined;
      if (vector) {
        await db.$executeRawUnsafe(`UPDATE "ContentAwarenessEmbedding" e SET embedding=$1::vector,
          "updatedAt"=CURRENT_TIMESTAMP,"leaseToken"=NULL,"leaseUntil"=NULL,"retryAfter"=NULL
          FROM "ContentAwareness" a WHERE e."postId"=a."postId" AND e."mediaAssetId"=a."mediaAssetId"
          AND e."postId"=$2 AND e."mediaAssetId"=$3 AND e."leaseToken"=$4 AND ${fingerprint}=$5`,
          vector, row.postId, row.mediaAssetId, token, row.fingerprint);
      } else {
        await db.$executeRawUnsafe(`UPDATE "ContentAwarenessEmbedding" SET "leaseToken"=NULL,
          "leaseUntil"=NULL,"retryAfter"=CURRENT_TIMESTAMP + interval '1 hour'
          WHERE "postId"=$1 AND "mediaAssetId"=$2 AND "leaseToken"=$3`, row.postId,row.mediaAssetId,token);
      }
    }
  }
}
// The database scope mirrors the final Prisma visibility check. Vector results
// are still revalidated after ranking, including the current storage identity.
const sourceJoins = `
  FROM "ContentAwareness" a
  JOIN "Post" p ON p.id=a."postId" AND p."creatorId"=a."creatorId" AND p.status='PUBLISHED'
  JOIN "CreatorProfile" c ON c."creatorId"=a."creatorId" AND c.status='APPROVED'
  JOIN "MediaAsset" m ON m.id=a."mediaAssetId" AND m."creatorId"=a."creatorId" AND m.status='READY'`;
const sourceScope = `a."creatorId"=$1
  AND (p.source <> 'TELEGRAM_CHANNEL' OR
    (($2::boolean = false OR p."telegramPublicationMode"='MINI_APP_AND_WEB')
      AND EXISTS (SELECT 1 FROM "PostMedia" pm JOIN "MediaAsset" rm ON rm.id=pm."mediaAssetId"
        WHERE pm."postId"=p.id AND rm.status='READY' AND rm.kind IN ('IMAGE','VIDEO'))))`;
const joinIndex = `JOIN "ContentAwarenessEmbedding" e
  ON e."postId"=a."postId" AND e."mediaAssetId"=a."mediaAssetId" AND e."creatorId"=a."creatorId"`;
// Do not rank a partially indexed creator. Text remains available while the
// existing queue catches up or if a source cannot be safely indexed.
export async function hasContentIndex(db: PrismaClient, creatorId: string, web = false) {
  const rows = await db.$queryRawUnsafe<{present:boolean}[]>(`SELECT
    EXISTS (SELECT 1 ${sourceJoins} ${joinIndex} WHERE ${sourceScope} AND e.embedding IS NOT NULL AND e.fingerprint=${fingerprint})
    AND NOT EXISTS (SELECT 1 ${sourceJoins} ${joinIndex} WHERE ${sourceScope}
      AND e."creatorId"=$1 AND e.embedding IS NULL) AS present`, creatorId, web);
  return rows[0]?.present === true;
}
// Exact cosine ranking is scoped to the creator before sorting. The caller
// revalidates publication visibility and source identity through Prisma.
export async function semanticContentCandidates(db: PrismaClient, creatorId: string, vector: string, web = false) {
  return db.$queryRawUnsafe<{postId:string; mediaAssetId:string; similarity:number}[]>(`
    SELECT a."postId",a."mediaAssetId",1-(e.embedding <=> $3::vector) AS similarity
    ${sourceJoins} ${joinIndex} WHERE ${sourceScope} AND e.embedding IS NOT NULL AND e.fingerprint=${fingerprint}
    ORDER BY e.embedding <=> $3::vector LIMIT 40`, creatorId, web, vector);
}
