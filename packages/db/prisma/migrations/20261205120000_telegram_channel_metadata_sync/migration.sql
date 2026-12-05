ALTER TABLE "TelegramChannel"
  ADD COLUMN "description" TEXT,
  ADD COLUMN "photoFileUniqueId" TEXT,
  ADD COLUMN "lastTelegramMetadataSyncAt" TIMESTAMP(3),
  ADD COLUMN "lastTelegramMetadataSyncAttemptAt" TIMESTAMP(3);

CREATE INDEX "TelegramChannel_status_lastTelegramMetadataSyncAttemptAt_idx"
  ON "TelegramChannel"("status", "lastTelegramMetadataSyncAttemptAt");
