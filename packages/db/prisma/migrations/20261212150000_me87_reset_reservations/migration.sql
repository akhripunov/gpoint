-- Persist daily Reset reservations and whether the retiring generation ever
-- entered Full World. No chat content or Eros data is copied into GPoint.
ALTER TABLE "MyAiTestChat"
  ADD COLUMN "archivedWorldEnrolled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "resetReservedAt" TIMESTAMPTZ(6);

ALTER TABLE "MyAiTestChatArchive"
  ADD COLUMN "resetRequestedAt" TIMESTAMPTZ(6);

UPDATE "MyAiTestChatArchive"
SET "resetRequestedAt" = "archivedAt";

CREATE INDEX "MyAiTestChat_ownerUserId_resetReservedAt_idx"
  ON "MyAiTestChat"("ownerUserId", "resetReservedAt");
CREATE INDEX "MyAiTestChatArchive_ownerUserId_resetRequestedAt_idx"
  ON "MyAiTestChatArchive"("ownerUserId", "resetRequestedAt");
