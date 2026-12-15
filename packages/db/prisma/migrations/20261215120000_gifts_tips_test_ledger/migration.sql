-- CreateTable
CREATE TABLE "GiftOrder" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "invoiceUrl" TEXT,
    "paymentId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "recipientCreatorId" TEXT NOT NULL,
    "payerTelegramUserId" BIGINT NOT NULL,
    "giftId" TEXT NOT NULL,
    "iconId" TEXT NOT NULL,
    "giftName" TEXT NOT NULL,
    "amountStars" INTEGER NOT NULL,
    "creatorStars" INTEGER NOT NULL,
    "platformStars" INTEGER NOT NULL,
    "priceVersion" TEXT NOT NULL,
    "contractVersion" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "conversationRef" TEXT,
    "environment" TEXT NOT NULL,
    "botIdentity" TEXT NOT NULL,
    "deliveryStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deliveredAt" TIMESTAMP(3),

    CONSTRAINT "GiftOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GiftLedgerEntry" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "recipientKind" TEXT NOT NULL,
    "creatorId" TEXT,
    "operation" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'TIPS',
    "amountStars" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'XTR',
    "contractVersion" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "reversesId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GiftLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GiftReconciliationIssue" (
    "id" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "orderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "GiftReconciliationIssue_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GiftOrder_paymentId_key" ON "GiftOrder"("paymentId");

-- CreateIndex
CREATE INDEX "GiftOrder_recipientCreatorId_createdAt_id_idx" ON "GiftOrder"("recipientCreatorId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "GiftOrder_senderId_createdAt_id_idx" ON "GiftOrder"("senderId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "GiftLedgerEntry_reversesId_key" ON "GiftLedgerEntry"("reversesId");

-- CreateIndex
CREATE INDEX "GiftLedgerEntry_creatorId_createdAt_id_idx" ON "GiftLedgerEntry"("creatorId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "GiftLedgerEntry_orderId_operation_recipientKind_key" ON "GiftLedgerEntry"("orderId", "operation", "recipientKind");

-- CreateIndex
CREATE UNIQUE INDEX "GiftReconciliationIssue_dedupeKey_key" ON "GiftReconciliationIssue"("dedupeKey");

-- CreateIndex
CREATE INDEX "GiftReconciliationIssue_resolvedAt_createdAt_idx" ON "GiftReconciliationIssue"("resolvedAt", "createdAt");

-- AddForeignKey
ALTER TABLE "GiftOrder" ADD CONSTRAINT "GiftOrder_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "TelegramStarsPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GiftLedgerEntry" ADD CONSTRAINT "GiftLedgerEntry_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "GiftOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GiftLedgerEntry" ADD CONSTRAINT "GiftLedgerEntry_reversesId_fkey" FOREIGN KEY ("reversesId") REFERENCES "GiftLedgerEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GiftReconciliationIssue" ADD CONSTRAINT "GiftReconciliationIssue_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "GiftOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


CREATE UNIQUE INDEX "GiftOrder_senderId_requestId_key" ON "GiftOrder"("senderId", "requestId");
ALTER TABLE "GiftOrder" ADD CONSTRAINT "GiftOrder_contract_check" CHECK (
  "amountStars" BETWEEN 5 AND 10000 AND "amountStars" % 5 = 0 AND
  "creatorStars" = "amountStars" * 4 / 5 AND "platformStars" = "amountStars" / 5 AND
  "source" IN ('chat','profile') AND "environment" = 'TEST' AND
  "contractVersion" = 'tips-v1' AND "deliveryStatus" IN ('PENDING','DELIVERED','REFUNDED')
);
ALTER TABLE "GiftLedgerEntry" ADD CONSTRAINT "GiftLedgerEntry_contract_check" CHECK (
  "source" = 'TIPS' AND "currency" = 'XTR' AND "environment" = 'TEST' AND "contractVersion" = 'tips-v1' AND
  (("recipientKind" = 'CREATOR' AND "creatorId" IS NOT NULL) OR ("recipientKind" = 'PLATFORM' AND "creatorId" IS NULL)) AND
  (("operation" = 'CREDIT' AND "amountStars" > 0 AND "reversesId" IS NULL) OR
   ("operation" = 'REVERSAL' AND "amountStars" < 0 AND "reversesId" IS NOT NULL))
);
CREATE FUNCTION "gift_ledger_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Gift ledger entries are immutable';
END;
$$;
CREATE TRIGGER "gift_ledger_immutable" BEFORE UPDATE OR DELETE ON "GiftLedgerEntry"
FOR EACH ROW EXECUTE FUNCTION "gift_ledger_immutable"();
CREATE FUNCTION "gift_order_snapshot_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['deliveryStatus','deliveredAt','invoiceUrl']) IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['deliveryStatus','deliveredAt','invoiceUrl']) THEN
    RAISE EXCEPTION 'Gift order snapshot is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "gift_order_snapshot_immutable" BEFORE UPDATE ON "GiftOrder"
FOR EACH ROW EXECUTE FUNCTION "gift_order_snapshot_immutable"();
CREATE TRIGGER "gift_order_no_delete" BEFORE DELETE ON "GiftOrder"
FOR EACH ROW EXECUTE FUNCTION "gift_ledger_immutable"();
CREATE FUNCTION "gift_ledger_validate"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE gift "GiftOrder"%ROWTYPE; original "GiftLedgerEntry"%ROWTYPE;
BEGIN
  SELECT * INTO STRICT gift FROM "GiftOrder" WHERE id = NEW."orderId";
  IF NEW.environment <> gift.environment OR NEW."contractVersion" <> gift."contractVersion" OR
     (NEW."recipientKind" = 'CREATOR' AND NEW."creatorId" IS DISTINCT FROM gift."recipientCreatorId") OR
     (NEW.operation = 'CREDIT' AND NEW."amountStars" <> CASE WHEN NEW."recipientKind" = 'CREATOR' THEN gift."creatorStars" ELSE gift."platformStars" END) THEN
    RAISE EXCEPTION 'Gift ledger entry differs from order snapshot';
  END IF;
  IF NEW.operation = 'REVERSAL' THEN
    SELECT * INTO STRICT original FROM "GiftLedgerEntry" WHERE id = NEW."reversesId";
    IF original.operation <> 'CREDIT' OR original."orderId" <> NEW."orderId" OR
       original."recipientKind" <> NEW."recipientKind" OR original."creatorId" IS DISTINCT FROM NEW."creatorId" OR
       NEW."amountStars" <> -original."amountStars" THEN
      RAISE EXCEPTION 'Gift reversal differs from original credit';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "gift_ledger_validate" BEFORE INSERT ON "GiftLedgerEntry"
FOR EACH ROW EXECUTE FUNCTION "gift_ledger_validate"();
