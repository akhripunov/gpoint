-- Additive extension of the existing immutable premium financial journal.
ALTER TABLE "PremiumFinancialEvent" ADD COLUMN "amountNano" BIGINT, ADD COLUMN "recipientId" TEXT, ADD COLUMN "reversesKey" TEXT;
ALTER TABLE "PremiumFinancialEvent" DROP CONSTRAINT "PremiumFinancialEvent_check";
ALTER TABLE "PremiumFinancialEvent" ADD CONSTRAINT "PremiumFinancialEvent_check" CHECK (
 (kind = 'PAYMENT' AND "amountStars" > 0) OR (kind = 'REFUND' AND "amountStars" < 0) OR
 (kind IN ('RECEIPT','RECEIPT_REVERSAL','CREATOR_CREDIT','PLATFORM_CREDIT','UNALLOCATED','CLOSE','CREATOR_REVERSAL','PLATFORM_REVERSAL','UNALLOCATED_REVERSAL') AND "amountStars" = 0 AND "amountNano" IS NOT NULL));
ALTER TABLE "PremiumFinancialEvent" ADD CONSTRAINT "PremiumFinancialEvent_distribution_check" CHECK (
 kind IN ('PAYMENT','REFUND') OR
 (kind IN ('RECEIPT','PLATFORM_CREDIT','CREATOR_CREDIT','UNALLOCATED') AND "amountNano" >= 0 AND
   (kind <> 'CREATOR_CREDIT' OR "recipientId" IS NOT NULL)) OR
 (kind IN ('RECEIPT_REVERSAL','PLATFORM_REVERSAL','CREATOR_REVERSAL','UNALLOCATED_REVERSAL') AND "amountNano" <= 0 AND "reversesKey" IS NOT NULL AND
   (kind <> 'CREATOR_REVERSAL' OR "recipientId" IS NOT NULL)) OR (kind = 'CLOSE' AND "amountNano" = 0));
CREATE TABLE "CreatorRevenueIntent" (
 id TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
 "creatorId" TEXT NOT NULL, "sessionId" TEXT NOT NULL, "clientMessageId" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "lastCheckedAt" TIMESTAMP(3),
 UNIQUE ("userId", "clientMessageId"));
CREATE INDEX ON "CreatorRevenueIntent" ("lastCheckedAt", "createdAt");
CREATE TABLE "CreatorRevenueActivity" (
 id TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT,
 "creatorId" TEXT NOT NULL, "sessionId" TEXT NOT NULL, "responseId" TEXT NOT NULL, "clientMessageId" TEXT NOT NULL,
 "periodId" TEXT NOT NULL REFERENCES "PremiumSubscriptionPeriod"(id) ON DELETE RESTRICT, "completedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE ("userId", "clientMessageId"), UNIQUE ("userId", "responseId"));
CREATE INDEX ON "CreatorRevenueActivity" ("periodId", "creatorId");
CREATE TRIGGER "CreatorRevenueActivity_immutable" BEFORE UPDATE OR DELETE ON "CreatorRevenueActivity"
 FOR EACH ROW EXECUTE FUNCTION gpoint_premium_event_immutable();
