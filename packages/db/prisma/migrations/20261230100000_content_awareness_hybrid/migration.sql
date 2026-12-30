BEGIN;
-- Requires pgvector in the existing PostgreSQL installation. No existing data is rewritten.
CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE "ContentAwarenessEmbedding" (
  "postId" TEXT NOT NULL,
  "mediaAssetId" TEXT NOT NULL,
  "creatorId" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "embedding" vector(512),
  "leaseToken" TEXT,
  "leaseUntil" TIMESTAMP(3),
  "retryAfter" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3),
  PRIMARY KEY ("postId", "mediaAssetId"),
  FOREIGN KEY ("postId", "mediaAssetId") REFERENCES "ContentAwareness" ("postId", "mediaAssetId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE "ContentAwarenessEmbeddingUsage" (
  "day" DATE NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('query', 'document')),
  "requests" BIGINT NOT NULL DEFAULT 0 CHECK ("requests" >= 0),
  "unconfirmedRequests" BIGINT NOT NULL DEFAULT 0 CHECK ("unconfirmedRequests" >= 0),
  "reportedTokens" BIGINT NOT NULL DEFAULT 0 CHECK ("reportedTokens" >= 0),
  "estimatedNanoUsd" BIGINT NOT NULL DEFAULT 0 CHECK ("estimatedNanoUsd" >= 0),
  PRIMARY KEY ("day", "kind")
);
-- Maintain a durable queue when descriptions change. No provider calls occur
-- inside the transaction. Existing rows are enqueued once.
CREATE FUNCTION gpoint_queue_content_embedding() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE fp text;
BEGIN
  fp := md5(jsonb_build_array(NEW.description, NEW."creatorId", 'voyage-4-lite', 512)::text);
  INSERT INTO "ContentAwarenessEmbedding" ("postId","mediaAssetId","creatorId",fingerprint)
    VALUES (NEW."postId",NEW."mediaAssetId",NEW."creatorId",fp)
  ON CONFLICT ("postId","mediaAssetId") DO UPDATE SET fingerprint=EXCLUDED.fingerprint, "creatorId"=EXCLUDED."creatorId",
    embedding=NULL,"leaseToken"=NULL,"leaseUntil"=NULL,"retryAfter"=NULL,"updatedAt"=NULL
    WHERE "ContentAwarenessEmbedding".fingerprint IS DISTINCT FROM EXCLUDED.fingerprint;
  RETURN NEW;
END $$;
CREATE TRIGGER gpoint_content_embedding_changed
AFTER INSERT OR UPDATE OF description, "creatorId" ON "ContentAwareness"
FOR EACH ROW EXECUTE FUNCTION gpoint_queue_content_embedding();
INSERT INTO "ContentAwarenessEmbedding" ("postId","mediaAssetId","creatorId",fingerprint)
SELECT "postId","mediaAssetId","creatorId",
  md5(jsonb_build_array(description,"creatorId",'voyage-4-lite',512)::text)
FROM "ContentAwareness"
ON CONFLICT ("postId","mediaAssetId") DO NOTHING;
CREATE INDEX "ContentAwarenessEmbedding_pending_idx" ON "ContentAwarenessEmbedding" ("creatorId","postId","mediaAssetId")
  WHERE embedding IS NULL;
CREATE INDEX "ContentAwarenessEmbedding_creator_idx" ON "ContentAwarenessEmbedding" ("creatorId");
COMMIT;
