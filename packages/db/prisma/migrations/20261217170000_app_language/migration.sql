ALTER TABLE "User" ADD COLUMN "appLanguage" TEXT;
ALTER TABLE "User" ADD CONSTRAINT "User_appLanguage_check" CHECK ("appLanguage" IS NULL OR "appLanguage" ~ '^[a-z]{2,3}$');
