-- Etapa 0 — integridade financeira.
-- Mudanças aditivas: nenhuma linha existente é alterada ou apagada.

-- Identidade de cada efeito financeiro (liquidação, estorno, chargeback).
-- Linhas antigas ficam com NULL (o índice único permite vários NULL no PostgreSQL).
ALTER TABLE "Transaction" ADD COLUMN "idempotencyKey" TEXT;
CREATE UNIQUE INDEX "Transaction_idempotencyKey_key" ON "Transaction"("idempotencyKey");
CREATE INDEX "Transaction_chargeId_idx" ON "Transaction"("chargeId");

-- Saldo acumulado em 64 bits. Conversão INTEGER -> BIGINT preserva todos os valores.
ALTER TABLE "LedgerEntry" ALTER COLUMN "balanceAfterCents" SET DATA TYPE BIGINT;
