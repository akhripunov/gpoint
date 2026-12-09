ALTER TABLE "User"
  ADD COLUMN "publicDisplayName" TEXT,
  ADD COLUMN "publicUsername" TEXT;

CREATE UNIQUE INDEX "User_publicUsername_ci_key"
  ON "User" (lower("publicUsername"))
  WHERE "publicUsername" IS NOT NULL;
