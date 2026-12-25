-- Record the one-time launch decision without creating a financial reward.
ALTER TABLE "UserAccessEntitlement" ADD COLUMN "publicLaunchTrialEvaluatedAt" TIMESTAMP(3);
