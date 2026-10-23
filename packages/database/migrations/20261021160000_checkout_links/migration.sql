-- Checkout transparente: links públicos de pagamento e pedidos feitos por eles.
-- Aditiva. Nenhuma coluna guarda dado de cartão.

-- CreateTable
CREATE TABLE "CheckoutLink" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "methods" "ChargeMethod"[],
    "maxInstallments" INTEGER NOT NULL DEFAULT 1,
    "headline" TEXT,
    "subheadline" TEXT,
    "accentColor" TEXT NOT NULL DEFAULT '#d8ef86',
    "logoUrl" TEXT,
    "bannerUrl" TEXT,
    "guaranteeText" TEXT,
    "successUrl" TEXT,
    "collectPhone" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CheckoutLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CheckoutOrder" (
    "id" TEXT NOT NULL,
    "checkoutLinkId" TEXT NOT NULL,
    "chargeId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "affiliationId" TEXT,
    "buyerIp" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CheckoutOrder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CheckoutLink_slug_key" ON "CheckoutLink"("slug");

-- CreateIndex
CREATE INDEX "CheckoutLink_companyId_idx" ON "CheckoutLink"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "CheckoutOrder_chargeId_key" ON "CheckoutOrder"("chargeId");

-- CreateIndex
CREATE UNIQUE INDEX "CheckoutOrder_tokenHash_key" ON "CheckoutOrder"("tokenHash");

-- CreateIndex
CREATE INDEX "CheckoutOrder_checkoutLinkId_createdAt_idx" ON "CheckoutOrder"("checkoutLinkId", "createdAt");

-- AddForeignKey
ALTER TABLE "CheckoutLink" ADD CONSTRAINT "CheckoutLink_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutLink" ADD CONSTRAINT "CheckoutLink_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutOrder" ADD CONSTRAINT "CheckoutOrder_checkoutLinkId_fkey" FOREIGN KEY ("checkoutLinkId") REFERENCES "CheckoutLink"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutOrder" ADD CONSTRAINT "CheckoutOrder_chargeId_fkey" FOREIGN KEY ("chargeId") REFERENCES "Charge"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutOrder" ADD CONSTRAINT "CheckoutOrder_affiliationId_fkey" FOREIGN KEY ("affiliationId") REFERENCES "Affiliation"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Faixas que o serviço já valida.
ALTER TABLE "CheckoutLink" ADD CONSTRAINT "CheckoutLink_installments_range" CHECK ("maxInstallments" BETWEEN 1 AND 12);
ALTER TABLE "CheckoutLink" ADD CONSTRAINT "CheckoutLink_methods_present" CHECK (cardinality("methods") >= 1);
