-- Owner-only My AI Test Chat pointers and daily quota/idempotency metadata.
-- No message text, prompts, genome copies, or memory are stored in GPoint.
CREATE TABLE "MyAiTestChat" (
  "id" TEXT NOT NULL,
  "ownerUserId" TEXT NOT NULL,
  "creatorId" TEXT NOT NULL,
  "generation" INTEGER NOT NULL DEFAULT 1,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "erosUserId" UUID NOT NULL,
  "erosCreatorId" UUID NOT NULL,
  "instanceId" UUID,
  "sessionId" UUID,
  "archivedErosUserId" UUID,
  "archivedInstanceId" UUID,
  "lastResetRequestId" UUID,
  "leaseToken" UUID,
  "leaseExpiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MyAiTestChat_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MyAiTestChat_generation_check" CHECK ("generation" >= 1),
  CONSTRAINT "MyAiTestChat_status_check" CHECK ("status" IN ('ACTIVE', 'RESET_PENDING', 'START_PENDING')),
  CONSTRAINT "MyAiTestChat_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MyAiTestChat_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "Creator"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "MyAiTestChat_ownerUserId_creatorId_key" ON "MyAiTestChat"("ownerUserId", "creatorId");
CREATE INDEX "MyAiTestChat_creatorId_updatedAt_idx" ON "MyAiTestChat"("creatorId", "updatedAt");

CREATE TABLE "MyAiTestChatTurn" (
  "id" TEXT NOT NULL,
  "ownerUserId" TEXT NOT NULL,
  "creatorId" TEXT NOT NULL,
  "generation" INTEGER NOT NULL,
  "usageDate" DATE NOT NULL,
  "clientMessageId" UUID NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'RESERVED',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "MyAiTestChatTurn_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MyAiTestChatTurn_generation_check" CHECK ("generation" >= 1),
  CONSTRAINT "MyAiTestChatTurn_status_check" CHECK ("status" IN ('RESERVED', 'COMPLETED', 'FAILED')),
  CONSTRAINT "MyAiTestChatTurn_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MyAiTestChatTurn_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "Creator"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "MyAiTestChatTurn_creatorId_usageDate_clientMessageId_key" ON "MyAiTestChatTurn"("creatorId", "usageDate", "clientMessageId");
CREATE INDEX "MyAiTestChatTurn_creatorId_usageDate_status_idx" ON "MyAiTestChatTurn"("creatorId", "usageDate", "status");

CREATE TABLE "MyAiTestChatArchive" (
  "id" TEXT NOT NULL,
  "ownerUserId" TEXT NOT NULL,
  "creatorId" TEXT NOT NULL,
  "generation" INTEGER NOT NULL,
  "erosUserId" UUID NOT NULL,
  "instanceId" UUID,
  "archivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MyAiTestChatArchive_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MyAiTestChatArchive_generation_check" CHECK ("generation" >= 1),
  CONSTRAINT "MyAiTestChatArchive_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MyAiTestChatArchive_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "Creator"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "MyAiTestChatArchive_erosUserId_key" ON "MyAiTestChatArchive"("erosUserId");
CREATE UNIQUE INDEX "MyAiTestChatArchive_ownerUserId_creatorId_generation_key" ON "MyAiTestChatArchive"("ownerUserId", "creatorId", "generation");
CREATE INDEX "MyAiTestChatArchive_creatorId_archivedAt_idx" ON "MyAiTestChatArchive"("creatorId", "archivedAt");
