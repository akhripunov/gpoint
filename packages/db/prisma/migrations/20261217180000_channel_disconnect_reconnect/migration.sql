-- Preserve source identity when a creator reconnects a different channel.
ALTER TABLE "TelegramChannel" ADD COLUMN "leaveChatRequestedAt" TIMESTAMP(3), ADD COLUMN "leaveChatConfirmedAt" TIMESTAMP(3), ADD COLUMN "leaveChatLeaseUntil" TIMESTAMP(3);
ALTER TABLE "Post" ADD COLUMN "telegramSourceChatId" TEXT, ADD COLUMN "telegramSourceUsername" TEXT;
UPDATE "Post" p SET "telegramSourceChatId" = c."telegramChatId", "telegramSourceUsername" = c."username" FROM "TelegramChannel" c WHERE p."telegramChannelId" = c."id";
DROP INDEX "Post_telegramChannelId_telegramMessageId_key";
CREATE UNIQUE INDEX "Post_telegram_source_message_key" ON "Post"("telegramChannelId", "telegramSourceChatId", "telegramMessageId");
ALTER TABLE "CreatorProfile" ADD COLUMN "channelRegisteredAt" TIMESTAMP(3);
UPDATE "CreatorProfile" p SET "channelRegisteredAt" = COALESCE(c."connectedAt", c."createdAt") FROM "TelegramChannel" c WHERE p."creatorId" = c."creatorId" AND (c."status" = 'CONNECTED' OR c."connectedAt" IS NOT NULL);
