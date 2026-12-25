CREATE TABLE "TelegramSupportTicket" (
    "id" TEXT NOT NULL,
    "openUserId" TEXT,
    "telegramUserId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "topicId" INTEGER,
    "topicState" TEXT NOT NULL DEFAULT 'PENDING',
    "category" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    CONSTRAINT "TelegramSupportTicket_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TelegramSupportTicket_openUserId_key" ON "TelegramSupportTicket"("openUserId");
CREATE UNIQUE INDEX "TelegramSupportTicket_groupId_topicId_key" ON "TelegramSupportTicket"("groupId", "topicId");
CREATE TABLE "TelegramSupportMessage" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "senderRole" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "deliveryState" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TelegramSupportMessage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TelegramSupportMessage_sourceKey_key" ON "TelegramSupportMessage"("sourceKey");
CREATE INDEX "TelegramSupportMessage_ticketId_createdAt_idx" ON "TelegramSupportMessage"("ticketId", "createdAt");
ALTER TABLE "TelegramSupportMessage" ADD CONSTRAINT "TelegramSupportMessage_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "TelegramSupportTicket"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
