CREATE TABLE "CreatorAgreementAcceptance" (
  "id" TEXT NOT NULL, "userId" TEXT NOT NULL, "version" TEXT NOT NULL, "documentUrl" TEXT NOT NULL,
  "acceptedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "CreatorAgreementAcceptance_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CreatorAgreementAcceptance_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CreatorAgreementAcceptance_userId_version_key" ON "CreatorAgreementAcceptance"("userId", "version");
