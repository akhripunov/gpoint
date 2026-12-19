CREATE TABLE "PostComment" (
  "id" TEXT NOT NULL, "postId" TEXT NOT NULL, "userId" TEXT NOT NULL,
  "text" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'VISIBLE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PostComment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PostComment_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE "PostComment" ADD CONSTRAINT "PostComment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "PostComment_postId_status_createdAt_id_idx" ON "PostComment"("postId","status","createdAt","id");
CREATE INDEX "PostComment_userId_idx" ON "PostComment"("userId");
CREATE TABLE "ContentReport" (
  "id" TEXT NOT NULL, "reporterId" TEXT NOT NULL, "targetType" TEXT NOT NULL,
  "targetId" TEXT NOT NULL, "reason" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "ContentReport_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ContentReport_reporterId_targetType_targetId_key" ON "ContentReport"("reporterId","targetType","targetId");
CREATE INDEX "ContentReport_status_createdAt_idx" ON "ContentReport"("status","createdAt");
