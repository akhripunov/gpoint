-- Durable, identifier-only recovery intents for completed AI exchanges.
CREATE TABLE "ReferralExchangeIntent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "erosUserId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "clientMessageId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastCheckedAt" TIMESTAMP(3),
  CONSTRAINT "ReferralExchangeIntent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ReferralExchangeIntent_userId_clientMessageId_key" ON "ReferralExchangeIntent"("userId", "clientMessageId");
CREATE INDEX "ReferralExchangeIntent_lastCheckedAt_createdAt_idx" ON "ReferralExchangeIntent"("lastCheckedAt", "createdAt");
