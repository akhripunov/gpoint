CREATE TABLE "CreatorPayoutTon" (
  "payoutId" TEXT PRIMARY KEY REFERENCES "CreatorPayout"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "destinationRaw" TEXT NOT NULL CHECK ("destinationRaw" ~ '^0:[0-9a-f]{64}$'),
  "minimumMicroUsdt" BIGINT NOT NULL CHECK ("minimumMicroUsdt" > 0),
  "conversionPayer" TEXT NOT NULL CHECK ("conversionPayer" IN ('GPOINT','CREATOR')),
  "transferPayer" TEXT NOT NULL CHECK ("transferPayer" IN ('GPOINT','CREATOR'))
);
CREATE TABLE "CreatorPayoutTonQuote" (
  "payoutId" TEXT PRIMARY KEY REFERENCES "CreatorPayoutTon"("payoutId") ON DELETE RESTRICT ON UPDATE CASCADE,
  "grossMicroUsdt" BIGINT NOT NULL CHECK ("grossMicroUsdt" > 0),
  "conversionFeeMicroUsdt" BIGINT NOT NULL CHECK ("conversionFeeMicroUsdt" >= 0),
  "transferFeeMicroUsdt" BIGINT NOT NULL CHECK ("transferFeeMicroUsdt" >= 0),
  "transferFeeNanoTon" BIGINT NOT NULL CHECK ("transferFeeNanoTon" >= 0),
  "netMicroUsdt" BIGINT NOT NULL CHECK ("netMicroUsdt" > 0 AND "netMicroUsdt" <= "grossMicroUsdt"),
  "fragmentReferenceHash" TEXT NOT NULL UNIQUE, "exchangeReferenceHash" TEXT NOT NULL UNIQUE,
  "releasedNanoStars" BIGINT NOT NULL CHECK ("releasedNanoStars" > 0),
  "exchangedNanoTon" BIGINT NOT NULL CHECK ("exchangedNanoTon" > 0), "exchangedAt" TIMESTAMP(3) NOT NULL,
  "actorId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "CreatorPayoutTonProof" (
  "payoutId" TEXT PRIMARY KEY REFERENCES "CreatorPayoutTon"("payoutId") ON DELETE RESTRICT ON UPDATE CASCADE,
  "transactionHash" TEXT NOT NULL UNIQUE CHECK ("transactionHash" ~ '^[0-9a-f]{64}$'),
  "actorId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "CreatorPayoutTonExpense" (
  "payoutId" TEXT NOT NULL REFERENCES "CreatorPayoutTon"("payoutId") ON DELETE RESTRICT ON UPDATE CASCADE,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('CONVERSION','TRANSFER')),
  "currency" TEXT NOT NULL CHECK ("currency" IN ('USDT','TON')),
  "amount" BIGINT NOT NULL CHECK ("amount" >= 0),
  "equivalentMicroUsdt" BIGINT NOT NULL CHECK ("equivalentMicroUsdt" >= 0),
  "actorId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("payoutId", "kind")
);
CREATE TRIGGER "ton_payout_immutable" BEFORE UPDATE OR DELETE ON "CreatorPayoutTon"
FOR EACH ROW EXECUTE FUNCTION "gift_ledger_immutable"();
CREATE TRIGGER "ton_quote_immutable" BEFORE UPDATE OR DELETE ON "CreatorPayoutTonQuote"
FOR EACH ROW EXECUTE FUNCTION "gift_ledger_immutable"();
CREATE TRIGGER "ton_proof_immutable" BEFORE UPDATE OR DELETE ON "CreatorPayoutTonProof"
FOR EACH ROW EXECUTE FUNCTION "gift_ledger_immutable"();
CREATE TRIGGER "ton_expense_immutable" BEFORE UPDATE OR DELETE ON "CreatorPayoutTonExpense"
FOR EACH ROW EXECUTE FUNCTION "gift_ledger_immutable"();
