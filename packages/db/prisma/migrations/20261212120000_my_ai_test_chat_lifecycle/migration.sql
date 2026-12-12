-- Add inactivity bookkeeping for the existing owner-only test-chat identity.
-- No transcript or Eros-derived content is copied to GPoint.
ALTER TABLE "MyAiTestChat"
  ADD COLUMN "lastActivityAt" TIMESTAMP(3);

ALTER TABLE "MyAiTestChat"
  ADD COLUMN "lifecycleAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lifecycleNextAttemptAt" TIMESTAMP(3),
  ADD COLUMN "lifecycleLastErrorCode" TEXT;

-- Conservatively start the TTL from the row's last known activity for existing
-- sessions; this never enrolls, archives, erases, or changes the Eros identity.
UPDATE "MyAiTestChat"
SET "lastActivityAt" = "updatedAt"
WHERE "status" = 'ACTIVE' AND "sessionId" IS NOT NULL;

ALTER TABLE "MyAiTestChat"
  DROP CONSTRAINT "MyAiTestChat_status_check",
  ADD CONSTRAINT "MyAiTestChat_status_check"
    CHECK ("status" IN ('ACTIVE', 'RESET_PENDING', 'ERASURE_PENDING', 'START_PENDING', 'WORLD_SUSPEND_PENDING', 'INACTIVE'));

CREATE INDEX "MyAiTestChat_status_lastActivityAt_idx"
  ON "MyAiTestChat"("status", "lastActivityAt");

CREATE INDEX "MyAiTestChat_status_lifecycleNextAttemptAt_lastActivityAt_idx"
  ON "MyAiTestChat"("status", "lifecycleNextAttemptAt", "lastActivityAt");
