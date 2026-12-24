ALTER TABLE "GiftOrder" DROP CONSTRAINT "GiftOrder_contract_check";
ALTER TABLE "GiftOrder" ADD CONSTRAINT "GiftOrder_contract_check" CHECK (
  "amountStars" BETWEEN 5 AND 10000 AND "amountStars" % 5 = 0 AND
  "creatorStars" = "amountStars" * 4 / 5 AND "platformStars" = "amountStars" / 5 AND
  "source" IN ('chat','profile') AND "environment" IN ('TEST','PRODUCTION') AND
  "contractVersion" = 'tips-v1' AND "deliveryStatus" IN ('PENDING','DELIVERED','REFUNDED')
);
ALTER TABLE "GiftLedgerEntry" DROP CONSTRAINT "GiftLedgerEntry_contract_check";
ALTER TABLE "GiftLedgerEntry" ADD CONSTRAINT "GiftLedgerEntry_contract_check" CHECK (
  "source" = 'TIPS' AND "currency" = 'XTR' AND "environment" IN ('TEST','PRODUCTION') AND "contractVersion" = 'tips-v1' AND
  (("recipientKind" = 'CREATOR' AND "creatorId" IS NOT NULL) OR ("recipientKind" = 'PLATFORM' AND "creatorId" IS NULL)) AND
  (("operation" = 'CREDIT' AND "amountStars" > 0 AND "reversesId" IS NULL) OR
   ("operation" = 'REVERSAL' AND "amountStars" < 0 AND "reversesId" IS NOT NULL))
);
CREATE TABLE "CreatorPayout" (
  "id" TEXT PRIMARY KEY, "creatorId" TEXT NOT NULL, "requestKey" TEXT NOT NULL,
  "amountNano" BIGINT NOT NULL CHECK ("amountNano" > 0), "contractId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'RESERVED' CHECK ("status" IN ('RESERVED','PROCESSING','PAID','CANCELLED')),
  "externalReferenceHash" TEXT UNIQUE, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  UNIQUE ("creatorId","requestKey"),
  CHECK (("status" = 'PAID') = ("externalReferenceHash" IS NOT NULL))
);
CREATE INDEX "CreatorPayout_creatorId_status_idx" ON "CreatorPayout"("creatorId","status");
CREATE TABLE "CreatorPayoutEvent" (
  "id" TEXT PRIMARY KEY, "payoutId" TEXT NOT NULL REFERENCES "CreatorPayout"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('RESERVED','PROCESSING','PAID','CANCELLED')),
  "actorId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("payoutId","kind")
);
CREATE FUNCTION "creator_payout_transition"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['status','externalReferenceHash','updatedAt']) IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','externalReferenceHash','updatedAt']) OR
     NOT ((OLD.status = 'RESERVED' AND NEW.status IN ('PROCESSING','CANCELLED')) OR
          (OLD.status = 'PROCESSING' AND NEW.status IN ('PAID','CANCELLED'))) THEN
    RAISE EXCEPTION 'Invalid payout transition';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "creator_payout_transition" BEFORE UPDATE ON "CreatorPayout" FOR EACH ROW EXECUTE FUNCTION "creator_payout_transition"();
CREATE TRIGGER "creator_payout_no_delete" BEFORE DELETE ON "CreatorPayout" FOR EACH ROW EXECUTE FUNCTION "gift_ledger_immutable"();
CREATE TRIGGER "creator_payout_event_immutable" BEFORE UPDATE OR DELETE ON "CreatorPayoutEvent" FOR EACH ROW EXECUTE FUNCTION "gift_ledger_immutable"();
CREATE TABLE "GiftReceipt" (
  "orderId" TEXT PRIMARY KEY REFERENCES "GiftOrder"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "chargeId" TEXT NOT NULL UNIQUE, "amountStars" INTEGER NOT NULL CHECK ("amountStars" > 0),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER "gift_receipt_immutable" BEFORE UPDATE OR DELETE ON "GiftReceipt"
FOR EACH ROW EXECUTE FUNCTION "gift_ledger_immutable"();
