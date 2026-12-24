CREATE TABLE "CreatorReferralCode" (
  "creatorId" TEXT PRIMARY KEY REFERENCES "Creator"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  code TEXT NOT NULL UNIQUE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "CreatorReferralAttribution" (
  id TEXT PRIMARY KEY,
  "inviterCreatorId" TEXT NOT NULL REFERENCES "Creator"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "referredUserId" TEXT NOT NULL UNIQUE REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "referredCreatorId" TEXT UNIQUE REFERENCES "Creator"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "attributedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "firstEarnedAt" TIMESTAMP(3),
  "lastCheckedAt" TIMESTAMP(3),
  environment TEXT NOT NULL CHECK (environment IN ('TEST','PRODUCTION')),
  CHECK ("referredCreatorId" IS NULL OR "referredCreatorId" <> "inviterCreatorId")
);
CREATE INDEX "CreatorReferralAttribution_inviter_idx" ON "CreatorReferralAttribution" ("inviterCreatorId");
CREATE INDEX "CreatorReferralAttribution_check_idx" ON "CreatorReferralAttribution" ("lastCheckedAt");
CREATE TABLE "CreatorReferralCommission" (
  id TEXT PRIMARY KEY,
  "attributionId" TEXT NOT NULL REFERENCES "CreatorReferralAttribution"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "sourceKey" TEXT NOT NULL UNIQUE,
  "amountNano" BIGINT NOT NULL CHECK ("amountNano" <> 0),
  "platformAmountNano" BIGINT NOT NULL CHECK ("platformAmountNano" = -"amountNano"),
  "reversesId" TEXT UNIQUE REFERENCES "CreatorReferralCommission"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (("amountNano" > 0 AND "reversesId" IS NULL) OR ("amountNano" < 0 AND "reversesId" IS NOT NULL))
);
CREATE INDEX "CreatorReferralCommission_attribution_idx" ON "CreatorReferralCommission" ("attributionId");
CREATE TRIGGER "creator_referral_commission_immutable" BEFORE UPDATE OR DELETE ON "CreatorReferralCommission"
FOR EACH ROW EXECUTE FUNCTION "gift_ledger_immutable"();
