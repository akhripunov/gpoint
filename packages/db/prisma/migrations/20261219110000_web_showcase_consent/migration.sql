-- Explicit public website consent. Existing profiles and comments remain private to the app.
ALTER TABLE "CreatorProfile" ADD COLUMN "publicWebEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PostComment" ADD COLUMN "publicWebEnabled" BOOLEAN NOT NULL DEFAULT false;
