-- Archive metadata is independent of the import decision and cost ledger.
ALTER TABLE "SmartImportJob" ADD COLUMN "archivedAt" TIMESTAMP(3), ADD COLUMN "archivedBy" TEXT;
