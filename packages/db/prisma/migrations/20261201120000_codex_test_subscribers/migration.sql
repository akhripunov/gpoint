CREATE TABLE "CodexTestSubscriber" (
    "id" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "creatorId" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "instanceId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CodexTestSubscriber_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CodexTestSubscriber_instanceId_key" ON "CodexTestSubscriber"("instanceId");
CREATE UNIQUE INDEX "CodexTestSubscriber_ownerUserId_creatorId_slot_key" ON "CodexTestSubscriber"("ownerUserId", "creatorId", "slot");
CREATE INDEX "CodexTestSubscriber_ownerUserId_creatorId_idx" ON "CodexTestSubscriber"("ownerUserId", "creatorId");
ALTER TABLE "CodexTestSubscriber"
    ADD CONSTRAINT "CodexTestSubscriber_slot_check" CHECK ("slot" IN ('A', 'B'));

ALTER TABLE "CodexTestSubscriber"
    ADD CONSTRAINT "CodexTestSubscriber_ownerUserId_fkey"
    FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CodexTestSubscriber"
    ADD CONSTRAINT "CodexTestSubscriber_creatorId_fkey"
    FOREIGN KEY ("creatorId") REFERENCES "Creator"("id") ON DELETE CASCADE ON UPDATE CASCADE;
