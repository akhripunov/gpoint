CREATE TABLE "PremiumSubscription" (
 "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "invoicePayload" TEXT NOT NULL UNIQUE,
 "planVersion" TEXT NOT NULL, "priceStars" INTEGER NOT NULL CHECK ("priceStars" BETWEEN 1 AND 10000),
 "status" TEXT NOT NULL DEFAULT 'PENDING', "renewalStatus" TEXT NOT NULL DEFAULT 'UNKNOWN',
 "firstChargeId" TEXT UNIQUE, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "PremiumSubscription_userId_createdAt_idx" ON "PremiumSubscription"("userId","createdAt");
-- A user may have only one open subscription, including an outstanding invoice.
CREATE UNIQUE INDEX "PremiumSubscription_one_open" ON "PremiumSubscription"("userId")
 WHERE "status" IN ('PENDING','CHECKOUT_PENDING','ACTIVE','CANCELLED');
CREATE TABLE "PremiumSubscriptionPeriod" (
 "id" TEXT PRIMARY KEY, "subscriptionId" TEXT NOT NULL, "paymentId" TEXT NOT NULL UNIQUE,
 "chargeId" TEXT NOT NULL UNIQUE, "startsAt" TIMESTAMP(3) NOT NULL, "endsAt" TIMESTAMP(3) NOT NULL,
 "refundedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK ("endsAt" > "startsAt"),
 UNIQUE ("subscriptionId","endsAt"),
 FOREIGN KEY ("paymentId") REFERENCES "TelegramStarsPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 FOREIGN KEY ("subscriptionId") REFERENCES "PremiumSubscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "PremiumSubscriptionPeriod_subscriptionId_endsAt_idx" ON "PremiumSubscriptionPeriod"("subscriptionId","endsAt");
CREATE TABLE "PremiumFinancialEvent" (
 "id" TEXT PRIMARY KEY, "periodId" TEXT NOT NULL, "sourceKey" TEXT NOT NULL UNIQUE,
 "kind" TEXT NOT NULL, "amountStars" INTEGER NOT NULL,
 CHECK (("kind" = 'PAYMENT' AND "amountStars" > 0) OR ("kind" = 'REFUND' AND "amountStars" < 0)), "creatorPoolBasisPoints" INTEGER NOT NULL DEFAULT 2000,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY ("periodId") REFERENCES "PremiumSubscriptionPeriod"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE FUNCTION gpoint_premium_event_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'PremiumFinancialEvent is append-only'; END; $$;
CREATE TRIGGER "PremiumFinancialEvent_immutable" BEFORE UPDATE OR DELETE ON "PremiumFinancialEvent"
 FOR EACH ROW EXECUTE FUNCTION gpoint_premium_event_immutable();

CREATE TABLE "PremiumPaymentInbox" (
 "chargeId" TEXT PRIMARY KEY, "invoicePayload" TEXT NOT NULL, "telegramUserId" TEXT NOT NULL,
 "proof" JSONB NOT NULL, "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "processedAt" TIMESTAMP(3), "lastAttemptAt" TIMESTAMP(3)
);
CREATE INDEX "PremiumPaymentInbox_processedAt_receivedAt_idx" ON "PremiumPaymentInbox"("processedAt","receivedAt");
