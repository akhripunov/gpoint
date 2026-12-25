-- Preserve the existing gift contract and allow the single, explicitly versioned
-- one-Star pilot snapshot. Zero platform credits are never inserted.
ALTER TABLE "GiftOrder" DROP CONSTRAINT "GiftOrder_contract_check";
ALTER TABLE "GiftOrder" ADD CONSTRAINT "GiftOrder_contract_check" CHECK (
  "source" IN ('chat','profile') AND "environment" IN ('TEST','PRODUCTION') AND
  "deliveryStatus" IN ('PENDING','DELIVERED','REFUNDED') AND
  (
    ("contractVersion" = 'tips-v1' AND "amountStars" BETWEEN 5 AND 10000 AND
      "amountStars" % 5 = 0 AND "creatorStars" = "amountStars" * 4 / 5 AND
      "platformStars" = "amountStars" / 5) OR
    ("contractVersion" = 'tips-pilot-v1' AND "environment" = 'PRODUCTION' AND
      "giftId" = 'pilot' AND "priceVersion" = 'pilot-v1' AND
      "amountStars" = 1 AND "creatorStars" = 1 AND "platformStars" = 0)
  )
);
ALTER TABLE "GiftLedgerEntry" DROP CONSTRAINT "GiftLedgerEntry_contract_check";
ALTER TABLE "GiftLedgerEntry" ADD CONSTRAINT "GiftLedgerEntry_contract_check" CHECK (
  "source" = 'TIPS' AND "currency" = 'XTR' AND "environment" IN ('TEST','PRODUCTION') AND
  ("contractVersion" = 'tips-v1' OR
    ("contractVersion" = 'tips-pilot-v1' AND "environment" = 'PRODUCTION' AND "recipientKind" = 'CREATOR')) AND
  (("recipientKind" = 'CREATOR' AND "creatorId" IS NOT NULL) OR ("recipientKind" = 'PLATFORM' AND "creatorId" IS NULL)) AND
  (("operation" = 'CREDIT' AND "amountStars" > 0 AND "reversesId" IS NULL) OR
   ("operation" = 'REVERSAL' AND "amountStars" < 0 AND "reversesId" IS NOT NULL))
);
-- One pilot gift and one pilot subscription per owner, including after refunds.
CREATE UNIQUE INDEX "GiftOrder_one_payment_pilot_per_sender" ON "GiftOrder" ("senderId")
  WHERE "contractVersion" = 'tips-pilot-v1';
CREATE UNIQUE INDEX "PremiumSubscription_one_payment_pilot_per_user" ON "PremiumSubscription" ("userId")
  WHERE "planVersion" = 'premium-monthly-v1' AND "priceStars" = 1 AND "authorizationEnvironment" = 'production';
