-- CreateTable
CREATE TABLE "UserReferralCode" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserReferralCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserReferral" (
    "id" TEXT NOT NULL,
    "inviterId" TEXT NOT NULL,
    "referredId" TEXT NOT NULL,
    "codeId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "contractVersion" TEXT NOT NULL,
    "reasonCode" TEXT,
    "attributedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "qualifiedAt" TIMESTAMP(3),
    "rewardedAt" TIMESTAMP(3),

    CONSTRAINT "UserReferral_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReferralQualificationEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "responseId" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReferralQualificationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserAccessEntitlement" (
    "userId" TEXT NOT NULL,
    "freeSeconds" INTEGER NOT NULL DEFAULT 0,
    "referralSeconds" INTEGER NOT NULL DEFAULT 0,
    "accountedAt" TIMESTAMP(3) NOT NULL,
    "subscriptionEndsAt" TIMESTAMP(3),
    "intervalSeconds" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserAccessEntitlement_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "AccessRewardLedger" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "referralId" TEXT,
    "entryType" TEXT NOT NULL,
    "sourceEventId" TEXT NOT NULL,
    "durationSeconds" INTEGER NOT NULL,
    "contractVersion" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveAt" TIMESTAMP(3),

    CONSTRAINT "AccessRewardLedger_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UserReferralCode_userId_key" ON "UserReferralCode"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "UserReferralCode_code_key" ON "UserReferralCode"("code");

-- CreateIndex
CREATE UNIQUE INDEX "UserReferral_referredId_key" ON "UserReferral"("referredId");

-- CreateIndex
CREATE INDEX "UserReferral_inviterId_attributedAt_idx" ON "UserReferral"("inviterId", "attributedAt");

-- CreateIndex
CREATE INDEX "UserReferral_status_attributedAt_idx" ON "UserReferral"("status", "attributedAt");

-- CreateIndex
CREATE INDEX "ReferralQualificationEvent_userId_completedAt_idx" ON "ReferralQualificationEvent"("userId", "completedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ReferralQualificationEvent_userId_messageId_key" ON "ReferralQualificationEvent"("userId", "messageId");

-- CreateIndex
CREATE UNIQUE INDEX "AccessRewardLedger_sourceEventId_key" ON "AccessRewardLedger"("sourceEventId");

-- CreateIndex
CREATE INDEX "AccessRewardLedger_userId_createdAt_idx" ON "AccessRewardLedger"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AccessRewardLedger_referralId_entryType_key" ON "AccessRewardLedger"("referralId", "entryType");

-- AddForeignKey
ALTER TABLE "UserReferralCode" ADD CONSTRAINT "UserReferralCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserReferral" ADD CONSTRAINT "UserReferral_inviterId_fkey" FOREIGN KEY ("inviterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserReferral" ADD CONSTRAINT "UserReferral_referredId_fkey" FOREIGN KEY ("referredId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserReferral" ADD CONSTRAINT "UserReferral_codeId_fkey" FOREIGN KEY ("codeId") REFERENCES "UserReferralCode"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReferralQualificationEvent" ADD CONSTRAINT "ReferralQualificationEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserAccessEntitlement" ADD CONSTRAINT "UserAccessEntitlement_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessRewardLedger" ADD CONSTRAINT "AccessRewardLedger_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessRewardLedger" ADD CONSTRAINT "AccessRewardLedger_referralId_fkey" FOREIGN KEY ("referralId") REFERENCES "UserReferral"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Ledger entries are append-only. Corrections require a new authorized entry.
CREATE FUNCTION gpoint_access_ledger_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'AccessRewardLedger is append-only';
END;
$$;
CREATE TRIGGER "AccessRewardLedger_immutable"
BEFORE UPDATE OR DELETE ON "AccessRewardLedger"
FOR EACH ROW EXECUTE FUNCTION gpoint_access_ledger_immutable();
ALTER TABLE "UserReferral" ADD CONSTRAINT "UserReferral_no_self" CHECK ("inviterId" <> "referredId");
ALTER TABLE "UserAccessEntitlement" ADD CONSTRAINT "UserAccessEntitlement_bounds"
  CHECK ("freeSeconds" BETWEEN 0 AND 2592000 AND "referralSeconds" BETWEEN 0 AND "freeSeconds");
ALTER TABLE "AccessRewardLedger" ADD CONSTRAINT "AccessRewardLedger_positive" CHECK ("durationSeconds" > 0);

CREATE UNIQUE INDEX "ReferralQualificationEvent_userId_responseId_key" ON "ReferralQualificationEvent"("userId", "responseId");
