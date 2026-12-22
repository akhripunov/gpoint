-- Existing posts follow their channel's publication preference. Preserve pause,
-- connection state and the old manual-review safety requirement.
ALTER TABLE "TelegramChannel"
  ADD COLUMN "publicationMode" TEXT NOT NULL DEFAULT 'MINI_APP_AND_WEB',
  ADD COLUMN "importRequiresReview" BOOLEAN NOT NULL DEFAULT false;
UPDATE "TelegramChannel" SET "importRequiresReview" = true WHERE "importMode" = 'MANUAL';
ALTER TABLE "TelegramChannel" ADD CONSTRAINT "TelegramChannel_publicationMode_check"
  CHECK ("publicationMode" IN ('MINI_APP_AND_WEB', 'MINI_APP_ONLY'));

-- Persist the destination on each imported post so reconnecting a different
-- Telegram channel cannot expose the previous channel's private publications.
ALTER TABLE "Post" ADD COLUMN "telegramPublicationMode" TEXT NOT NULL DEFAULT 'MINI_APP_AND_WEB';
ALTER TABLE "Post" ADD CONSTRAINT "Post_telegramPublicationMode_check"
  CHECK ("telegramPublicationMode" IN ('MINI_APP_AND_WEB', 'MINI_APP_ONLY'));
