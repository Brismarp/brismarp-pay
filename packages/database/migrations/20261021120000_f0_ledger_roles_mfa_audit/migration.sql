-- Fase 0 dos saques USDT: ledger de partidas dobradas, papéis de plataforma, MFA (TOTP),
-- auditoria encadeada e rastreamento de liquidação. Mudanças aditivas.

-- CreateEnum
CREATE TYPE "gl_currency" AS ENUM ('BRL', 'USDT');

-- CreateEnum
CREATE TYPE "gl_account_kind" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE');

-- CreateEnum
CREATE TYPE "gl_side" AS ENUM ('DEBIT', 'CREDIT');

-- CreateEnum
CREATE TYPE "PlatformRole" AS ENUM ('RISK_ANALYST', 'WITHDRAWAL_APPROVER', 'TREASURY_OPERATOR', 'RECONCILIATION_ANALYST', 'AUDITOR');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "twoFactorEnabledAt" TIMESTAMP(3),
ADD COLUMN     "twoFactorLastStep" BIGINT,
ADD COLUMN     "twoFactorRecoveryHashes" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "Charge" ADD COLUMN     "providerCreditedAt" TIMESTAMP(3),
ADD COLUMN     "providerEstimatedCreditAt" TIMESTAMP(3),
ADD COLUMN     "providerNetValueCents" INTEGER,
ADD COLUMN     "providerPaidAt" TIMESTAMP(3),
ADD COLUMN     "settledAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ledger_accounts" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "gl_account_kind" NOT NULL,
    "normal_side" "gl_side" NOT NULL,
    "currency" "gl_currency" NOT NULL,
    "company_id" TEXT,
    "allow_negative" BOOLEAN NOT NULL DEFAULT false,
    "balance_minor" BIGINT NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_transactions" (
    "id" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "reference_type" TEXT,
    "reference_id" TEXT,
    "company_id" TEXT,
    "description" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" TEXT NOT NULL,
    "transaction_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "side" "gl_side" NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" "gl_currency" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformRoleAssignment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "PlatformRole" NOT NULL,
    "grantedById" TEXT NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "grantReason" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "revokeReason" TEXT,

    CONSTRAINT "PlatformRoleAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_events" (
    "id" TEXT NOT NULL,
    "sequence" BIGSERIAL NOT NULL,
    "action" TEXT NOT NULL,
    "actor_type" TEXT NOT NULL,
    "actor_user_id" TEXT,
    "company_id" TEXT,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT,
    "payload" JSONB NOT NULL,
    "prev_hash" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_code_key" ON "ledger_accounts"("code");

-- CreateIndex
CREATE INDEX "ledger_accounts_company_id_idx" ON "ledger_accounts"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_transactions_idempotency_key_key" ON "ledger_transactions"("idempotency_key");

-- CreateIndex
CREATE INDEX "ledger_transactions_reference_type_reference_id_idx" ON "ledger_transactions"("reference_type", "reference_id");

-- CreateIndex
CREATE INDEX "ledger_transactions_company_id_created_at_idx" ON "ledger_transactions"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "ledger_entries_account_id_created_at_idx" ON "ledger_entries"("account_id", "created_at");

-- CreateIndex
CREATE INDEX "ledger_entries_transaction_id_idx" ON "ledger_entries"("transaction_id");

-- CreateIndex
CREATE INDEX "PlatformRoleAssignment_userId_role_idx" ON "PlatformRoleAssignment"("userId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "audit_events_sequence_key" ON "audit_events"("sequence");

-- CreateIndex
CREATE UNIQUE INDEX "audit_events_hash_key" ON "audit_events"("hash");

-- CreateIndex
CREATE INDEX "audit_events_entity_type_entity_id_idx" ON "audit_events"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_events_company_id_created_at_idx" ON "audit_events"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "Charge_settledAt_providerCreditedAt_idx" ON "Charge"("settledAt", "providerCreditedAt");

-- AddForeignKey
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "ledger_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlatformRoleAssignment" ADD CONSTRAINT "PlatformRoleAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlatformRoleAssignment" ADD CONSTRAINT "PlatformRoleAssignment_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ===========================================================================
-- Proteções do ledger de partidas dobradas e da auditoria encadeada.
-- Garantidas no banco, além do código: um bug na aplicação não consegue
-- quebrar estas regras.
-- ===========================================================================

-- Valores sempre positivos; o lado (DEBIT/CREDIT) dá o sentido.
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_amount_positive" CHECK ("amount_minor" > 0);

-- Contas sem permissão de saldo negativo (ex.: reservas) nunca ficam negativas.
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_no_overdraft" CHECK ("allow_negative" OR "balance_minor" >= 0);

-- Lançamento na moeda da conta; nada de misturar BRL e USDT numa conta.
CREATE FUNCTION gl_entry_currency_matches() RETURNS trigger AS $$
DECLARE account_currency gl_currency;
BEGIN
  SELECT currency INTO account_currency FROM ledger_accounts WHERE id = NEW.account_id;
  IF account_currency IS DISTINCT FROM NEW.currency THEN
    RAISE EXCEPTION 'ledger: lançamento em % numa conta em %', NEW.currency, account_currency
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER ledger_entries_currency BEFORE INSERT ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION gl_entry_currency_matches();

-- O saldo em cache só muda por lançamento. A flag local da transação
-- distingue a atualização feita por este gatilho de qualquer UPDATE direto.
CREATE FUNCTION gl_apply_entry_to_balance() RETURNS trigger AS $$
BEGIN
  PERFORM set_config('brismarp.gl_balance_update', 'on', true);
  UPDATE ledger_accounts
     SET balance_minor = balance_minor + CASE WHEN NEW.side = normal_side THEN NEW.amount_minor ELSE -NEW.amount_minor END,
         version = version + 1
   WHERE id = NEW.account_id;
  PERFORM set_config('brismarp.gl_balance_update', 'off', true);
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER ledger_entries_balance AFTER INSERT ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION gl_apply_entry_to_balance();

CREATE FUNCTION gl_guard_account_update() RETURNS trigger AS $$
BEGIN
  IF NEW.code <> OLD.code OR NEW.kind <> OLD.kind OR NEW.normal_side <> OLD.normal_side
     OR NEW.currency <> OLD.currency OR NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.allow_negative <> OLD.allow_negative THEN
    RAISE EXCEPTION 'ledger: a definição de uma conta não pode mudar' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.balance_minor <> OLD.balance_minor OR NEW.version <> OLD.version)
     AND coalesce(current_setting('brismarp.gl_balance_update', true), 'off') <> 'on' THEN
    RAISE EXCEPTION 'ledger: saldo só muda por lançamento' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER ledger_accounts_guard BEFORE UPDATE ON ledger_accounts
  FOR EACH ROW EXECUTE FUNCTION gl_guard_account_update();

-- Imutabilidade: lançamentos, transações, contas e eventos de auditoria
-- não são alterados nem apagados. Correção é sempre um lançamento novo.
CREATE FUNCTION gl_reject_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '%: registros imutáveis não podem ser alterados nem apagados', TG_TABLE_NAME
    USING ERRCODE = 'check_violation';
END $$ LANGUAGE plpgsql;

CREATE TRIGGER ledger_entries_immutable BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION gl_reject_change();
CREATE TRIGGER ledger_transactions_immutable BEFORE UPDATE OR DELETE ON ledger_transactions
  FOR EACH ROW EXECUTE FUNCTION gl_reject_change();
CREATE TRIGGER ledger_accounts_no_delete BEFORE DELETE ON ledger_accounts
  FOR EACH ROW EXECUTE FUNCTION gl_reject_change();
CREATE TRIGGER audit_events_immutable BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION gl_reject_change();

-- Partidas dobradas: no commit, cada transação tem ao menos dois lançamentos
-- e fecha em zero dentro de cada moeda (débitos = créditos).
CREATE FUNCTION gl_assert_transaction_balanced(tx_id TEXT) RETURNS void AS $$
DECLARE
  entry_count INTEGER;
  unbalanced RECORD;
BEGIN
  SELECT count(*) INTO entry_count FROM ledger_entries WHERE transaction_id = tx_id;
  IF entry_count < 2 THEN
    RAISE EXCEPTION 'ledger: a transação % precisa de ao menos dois lançamentos', tx_id USING ERRCODE = 'check_violation';
  END IF;
  SELECT currency, sum(CASE WHEN side = 'DEBIT' THEN amount_minor ELSE -amount_minor END) AS diff
    INTO unbalanced
    FROM ledger_entries WHERE transaction_id = tx_id
   GROUP BY currency
  HAVING sum(CASE WHEN side = 'DEBIT' THEN amount_minor ELSE -amount_minor END) <> 0
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'ledger: a transação % não fecha em % (diferença %)', tx_id, unbalanced.currency, unbalanced.diff
      USING ERRCODE = 'check_violation';
  END IF;
END $$ LANGUAGE plpgsql;

CREATE FUNCTION gl_check_entry_transaction() RETURNS trigger AS $$
BEGIN
  PERFORM gl_assert_transaction_balanced(NEW.transaction_id);
  RETURN NULL;
END $$ LANGUAGE plpgsql;

CREATE FUNCTION gl_check_transaction_entries() RETURNS trigger AS $$
BEGIN
  PERFORM gl_assert_transaction_balanced(NEW.id);
  RETURN NULL;
END $$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER ledger_entries_balanced AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gl_check_entry_transaction();
CREATE CONSTRAINT TRIGGER ledger_transactions_have_entries AFTER INSERT ON ledger_transactions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gl_check_transaction_entries();
