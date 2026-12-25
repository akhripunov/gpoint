CREATE TABLE "PointsDay" (
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "dayKey" TEXT NOT NULL,
  "spent" INTEGER NOT NULL DEFAULT 0 CHECK ("spent" >= 0),
  "reserved" INTEGER NOT NULL DEFAULT 0 CHECK ("reserved" >= 0),
  PRIMARY KEY ("userId", "dayKey")
);
CREATE TABLE "PointsCredit" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "source" TEXT NOT NULL,
  "sourceRef" TEXT NOT NULL,
  "amount" INTEGER NOT NULL CHECK ("amount" > 0),
  "remaining" INTEGER NOT NULL CHECK ("remaining" >= 0 AND "remaining" <= "amount"),
  "expiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "PointsCredit_userId_source_sourceRef_key" ON "PointsCredit"("userId", "source", "sourceRef");
CREATE INDEX "PointsCredit_userId_expiresAt_idx" ON "PointsCredit"("userId", "expiresAt");
CREATE TABLE "PointsReservation" (
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "clientMessageId" TEXT NOT NULL,
  "creatorId" TEXT NOT NULL,
  "payloadHash" TEXT NOT NULL,
  "dayKey" TEXT NOT NULL,
  "dailyAmount" INTEGER NOT NULL CHECK ("dailyAmount" >= 0),
  "allocations" JSONB NOT NULL,
  "status" TEXT NOT NULL CHECK ("status" IN ('RESERVED', 'COMMITTED', 'RELEASED')),
  "sessionId" TEXT,
  "erosUserId" TEXT,
  "responseId" TEXT,
  "leaseUntil" TIMESTAMP(3),
  "leaseToken" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  PRIMARY KEY ("userId", "clientMessageId")
);
CREATE INDEX "PointsReservation_status_leaseUntil_idx" ON "PointsReservation"("status", "leaseUntil");
CREATE INDEX "PointsReservation_status_updatedAt_idx" ON "PointsReservation"("status", "updatedAt");
