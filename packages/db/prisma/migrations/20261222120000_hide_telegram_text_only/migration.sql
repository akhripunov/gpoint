-- Retain historical records for audit while removing media-less imports from publication.
UPDATE "Post" AS p
SET "status" = 'HIDDEN', "ingestStatus" = 'ARCHIVED', "updatedAt" = CURRENT_TIMESTAMP
WHERE p."source" = 'TELEGRAM_CHANNEL' AND p."status" = 'PUBLISHED'
  AND NOT EXISTS (
    SELECT 1 FROM "PostMedia" AS pm
    JOIN "MediaAsset" AS m ON m."id" = pm."mediaAssetId"
    WHERE pm."postId" = p."id" AND m."kind" IN ('IMAGE', 'VIDEO') AND m."status" = 'READY'
  );
