-- Rastreamento (Utmify, Meta, Google, TikTok) e marketplace de infoprodutos com afiliados.
-- Aditiva: só cria tipos, tabelas e índices; nada movimenta saldo.

-- CreateEnum
CREATE TYPE "TrackingProvider" AS ENUM ('UTMIFY', 'META', 'GOOGLE', 'TIKTOK');

-- CreateEnum
CREATE TYPE "ProductStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "AffiliationMode" AS ENUM ('AUTO', 'APPROVAL');

-- CreateEnum
CREATE TYPE "AffiliationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'REVOKED');

-- CreateTable
CREATE TABLE "TrackingIntegration" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "provider" "TrackingProvider" NOT NULL,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "secretSealed" TEXT,
    "secretHint" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TrackingIntegration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "priceCents" INTEGER NOT NULL,
    "coverUrl" TEXT,
    "salesPageUrl" TEXT,
    "commissionBps" INTEGER NOT NULL,
    "affiliationMode" "AffiliationMode" NOT NULL DEFAULT 'APPROVAL',
    "status" "ProductStatus" NOT NULL DEFAULT 'DRAFT',
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Affiliation" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "affiliateCompanyId" TEXT NOT NULL,
    "status" "AffiliationStatus" NOT NULL DEFAULT 'PENDING',
    "code" TEXT NOT NULL,
    "commissionBps" INTEGER NOT NULL,
    "requestedById" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Affiliation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TrackingIntegration_companyId_provider_key" ON "TrackingIntegration"("companyId", "provider");

-- CreateIndex
CREATE INDEX "Product_status_category_idx" ON "Product"("status", "category");

-- CreateIndex
CREATE INDEX "Product_companyId_idx" ON "Product"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "Affiliation_code_key" ON "Affiliation"("code");

-- CreateIndex
CREATE INDEX "Affiliation_affiliateCompanyId_idx" ON "Affiliation"("affiliateCompanyId");

-- CreateIndex
CREATE UNIQUE INDEX "Affiliation_productId_affiliateCompanyId_key" ON "Affiliation"("productId", "affiliateCompanyId");

-- AddForeignKey
ALTER TABLE "TrackingIntegration" ADD CONSTRAINT "TrackingIntegration_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Affiliation" ADD CONSTRAINT "Affiliation_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Affiliation" ADD CONSTRAINT "Affiliation_affiliateCompanyId_fkey" FOREIGN KEY ("affiliateCompanyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Faixas que o serviço já valida, repetidas no banco para nenhum caminho fugir delas.
ALTER TABLE "Product" ADD CONSTRAINT "Product_price_range" CHECK ("priceCents" BETWEEN 500 AND 10000000);
ALTER TABLE "Product" ADD CONSTRAINT "Product_commission_range" CHECK ("commissionBps" BETWEEN 100 AND 8000);
ALTER TABLE "Affiliation" ADD CONSTRAINT "Affiliation_commission_range" CHECK ("commissionBps" BETWEEN 100 AND 8000);
