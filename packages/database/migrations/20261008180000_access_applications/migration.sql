CREATE TYPE "AccessEntityType" AS ENUM ('INDIVIDUAL', 'BUSINESS');
CREATE TYPE "AccessApplicationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'REVOKED');

CREATE TABLE "AccessApplication" (
    "id" TEXT NOT NULL,
    "applicantId" TEXT NOT NULL,
    "entityType" "AccessEntityType" NOT NULL,
    "status" "AccessApplicationStatus" NOT NULL DEFAULT 'PENDING',
    "responsibleName" TEXT NOT NULL,
    "legalName" TEXT,
    "tradeName" TEXT,
    "taxIdCiphertext" TEXT,
    "taxIdLast4" TEXT,
    "segment" TEXT NOT NULL,
    "website" TEXT,
    "intendedUse" TEXT NOT NULL,
    "requestedMethods" JSONB NOT NULL,
    "contactName" TEXT NOT NULL,
    "contactEmail" TEXT NOT NULL,
    "contactPhone" TEXT NOT NULL,
    "city" TEXT,
    "state" TEXT,
    "privacyAcceptedAt" TIMESTAMP(3) NOT NULL,
    "privacyNoticeVersion" TEXT NOT NULL DEFAULT 'dev-0.1',
    "decisionReason" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AccessApplication_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AccessApplication_applicantId_status_idx" ON "AccessApplication"("applicantId", "status");
CREATE INDEX "AccessApplication_status_createdAt_idx" ON "AccessApplication"("status", "createdAt");
ALTER TABLE "AccessApplication" ADD CONSTRAINT "AccessApplication_applicantId_fkey"
  FOREIGN KEY ("applicantId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AccessApplication" ADD CONSTRAINT "AccessApplication_decidedById_fkey"
  FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
