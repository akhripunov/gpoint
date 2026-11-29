ALTER TABLE "CodexDeviceAuthorization"
ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'CONVERSATION';

CREATE TABLE "CodexTestPersonaGrant" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accessTokenHash" TEXT NOT NULL,
    "refreshTokenHash" TEXT NOT NULL,
    "accessExpiresAt" TIMESTAMP(3) NOT NULL,
    "refreshExpiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CodexTestPersonaGrant_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CodexTestPersonaGrant_accessTokenHash_key" ON "CodexTestPersonaGrant"("accessTokenHash");
CREATE UNIQUE INDEX "CodexTestPersonaGrant_refreshTokenHash_key" ON "CodexTestPersonaGrant"("refreshTokenHash");
CREATE INDEX "CodexTestPersonaGrant_userId_revokedAt_idx" ON "CodexTestPersonaGrant"("userId", "revokedAt");
CREATE INDEX "CodexTestPersonaGrant_refreshExpiresAt_idx" ON "CodexTestPersonaGrant"("refreshExpiresAt");
ALTER TABLE "CodexTestPersonaGrant" ADD CONSTRAINT "CodexTestPersonaGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
