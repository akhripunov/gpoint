CREATE TABLE "SmartImportJob" (
  "id" TEXT NOT NULL, "channelId" TEXT NOT NULL, "chatId" TEXT NOT NULL,
  "messageId" INTEGER NOT NULL, "groupId" TEXT, "version" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'QUEUED', "reason" TEXT, "payload" JSONB NOT NULL, "result" JSONB, "usage" JSONB,
  "attempts" INTEGER NOT NULL DEFAULT 0, "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "leaseUntil" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "SmartImportJob_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SmartImportJob_channelId_chatId_messageId_version_key" ON "SmartImportJob"("channelId","chatId","messageId","version");
CREATE INDEX "SmartImportJob_state_nextAttemptAt_idx" ON "SmartImportJob"("state","nextAttemptAt");

ALTER TABLE "Post" ADD COLUMN "moderationEvidence" JSONB;
