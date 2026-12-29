CREATE TABLE "ContentAwareness" (
    "postId" TEXT NOT NULL,
    "mediaAssetId" TEXT NOT NULL,
    "creatorId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "keywords" TEXT[] NOT NULL,
    "sourceVersion" TEXT NOT NULL,
    "analyzerVersion" TEXT NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ContentAwareness_pkey" PRIMARY KEY ("postId", "mediaAssetId")
);
CREATE INDEX "ContentAwareness_creatorId_postId_idx" ON "ContentAwareness"("creatorId", "postId");
ALTER TABLE "ContentAwareness" ADD CONSTRAINT "ContentAwareness_postId_mediaAssetId_fkey" FOREIGN KEY ("postId", "mediaAssetId") REFERENCES "PostMedia"("postId", "mediaAssetId") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ContentAwarenessConversation" (
    "userId" TEXT NOT NULL,
    "creatorId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ContentAwarenessConversation_pkey" PRIMARY KEY ("userId", "creatorId")
);
