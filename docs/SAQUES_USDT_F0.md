# Saques USDT — Fase 0: fundação contábil e de segurança

Primeira fase do módulo de saques em USDT, aprovada em 21/10/2026. Não cria saque
nenhum: monta o que um saque vai precisar para ser seguro. São cinco peças: um ledger de
partidas dobradas, o rastreamento da liquidação real, papéis de plataforma, MFA de
verdade e uma trilha de auditoria encadeada.

Regra que orienta tudo: **o saldo elegível para saque fica zero até o processador
confirmar o crédito**. Aprovação de cobrança não é dinheiro na conta.

## O que mudou

| Item | Antes | Agora |
|---|---|---|
| Ledger | Extrato de uma coluna (`LedgerEntry.balanceAfterCents`). Sem contrapartida, sem distinção entre vendido e recebido. | Ledger de partidas dobradas (`ledger_accounts`, `ledger_transactions`, `ledger_entries`) com saldo por moeda (BRL em centavos, USDT em micro-unidades). O extrato antigo continua sendo gravado na mesma transação (*dual-write*). |
| Liquidação | `APPROVED` creditava saldo imediatamente. | A cobrança guarda `providerNetValueCents`, `providerPaidAt`, `providerEstimatedCreditAt`, `providerCreditedAt` e `settledAt`. O líquido só sai de *a receber* para *disponível* quando a Asaas informa a data de crédito e essa data já passou. |
| Saldo elegível | Não existia. | `max(disponível, 0)`. Exposto em `GET /v1/companies/:companyId/balances` (OWNER, ADMIN, FINANCE). |
| MFA | Conta marcada com 2FA ficava bloqueada (Etapa 0); ninguém conseguia ativar. | TOTP RFC 6238 (30 s, 6 dígitos, tolerância de ±1 passo), proteção contra reuso do mesmo código, 10 códigos de recuperação guardados só como hash SHA-256. Segredo cifrado com AES-256-GCM. Tela em `/account/security` e segunda etapa no login. |
| Papéis de plataforma | Só `isPlatformAdmin`, que dava acesso a tudo. | `RISK_ANALYST`, `WITHDRAWAL_APPROVER`, `TREASURY_OPERATOR`, `RECONCILIATION_ANALYST`, `AUDITOR`. Lidos do banco a cada requisição; exigem MFA ativo; ninguém atribui papel a si mesmo; histórico de concessão e revogação. `isPlatformAdmin` sozinho não abre rotas financeiras. |
| Auditoria | `AuditLog` editável. | `audit_events` com encadeamento SHA-256 (cada evento carrega o hash do anterior), gravação serializada por *advisory lock* e verificação de integridade sob demanda. O `AuditLog` antigo continua. |

## Modelo contábil

Contas por empresa (passivo da plataforma com o lojista, em BRL):

| Código | Significado | Pode ficar negativa? |
|---|---|---|
| `cliente:{id}:a_receber` | Vendido e ainda não creditado pelo processador. Não é sacável. | Sim |
| `cliente:{id}:disponivel` | Creditado pelo processador e devido ao lojista. | Sim: estorno ou chargeback depois do crédito vira dívida do lojista e não pode ser bloqueado. |
| `cliente:{id}:reservado` | Reservado para um saque solicitado (usado a partir da F2). | Não: impede liberar a mesma reserva duas vezes. |

Contas da plataforma: `recebiveis_processador`, `caixa_asaas`, `receita_tarifas`,
`despesa_tarifas_processador` e `abertura_pendente_conciliacao` (todas com prefixo
`plataforma:`).

Lançamentos automáticos, todos idempotentes pela chave indicada:

| Evento | Débito | Crédito | Chave |
|---|---|---|---|
| Cobrança aprovada | recebíveis do processador (bruto) | a receber (líquido) + receita de tarifas | `gl:charge:{id}:approved` |
| Crédito confirmado pela Asaas | a receber (líquido); caixa Asaas + despesa de tarifa do processador | disponível (líquido); recebíveis do processador (bruto) | `gl:charge:{id}:settled` |
| Estorno ou chargeback antes do crédito | a receber + receita de tarifas | recebíveis do processador | `gl:charge:{id}:refund:{refundId}` / chave do débito |
| Estorno ou chargeback depois do crédito | disponível + receita de tarifas | caixa Asaas | idem |
| Chargeback revertido | o inverso do chargeback | | chave do evento |
| Saldo de abertura | a receber | abertura pendente de conciliação | `gl:opening:{companyId}` |

**Invariante de conciliação:** saldo do extrato antigo = a receber + disponível + reservado,
por empresa. `GET /v1/admin/ledger/reconciliation` mostra a diferença; ela deve ser zero.

## Proteções no banco

A migração `20261021120000_f0_ledger_roles_mfa_audit` coloca as regras no Postgres, para que
nenhum caminho fora do serviço (SQL manual, script, bug) consiga burlá-las:

- valor de lançamento sempre positivo (`ledger_entries_amount_positive`);
- moeda do lançamento igual à da conta (`ledger_entries_currency`);
- cada transação contábil tem pelo menos dois lançamentos e fecha em zero por moeda,
  conferido no `COMMIT` (`ledger_entries_balanced` e `ledger_transactions_have_entries`,
  *deferrable*);
- o saldo da conta só muda por lançamento: um gatilho atualiza o cache e recusa `UPDATE`
  direto em `balance_minor` (`ledger_accounts_guard`);
- conta que não aceita negativo não fica negativa (`ledger_accounts_no_overdraft`);
- lançamentos, transações e eventos de auditoria não aceitam `UPDATE` nem `DELETE`; contas
  não podem ser apagadas.

Correção de lançamento errado se faz com um lançamento de estorno, nunca editando o original.

## Antes do deploy

1. **Gerar a chave do MFA** e configurá-la no ambiente da API:

   ```bash
   openssl rand -hex 32
   ```

   Variável `BRISMAR_PAY_MFA_ENCRYPTION_KEY`. Não reutilize `JWT_SECRET` nem
   `BRISMAR_PAY_DOCUMENT_ENCRYPTION_KEY`. Sem ela, configurar MFA e entrar em conta com MFA
   respondem 503, ou seja, falham fechado. **Trocar essa chave invalida todos os MFAs
   ativos.**

2. **Diagnóstico dos dados atuais** (somente leitura):

   ```sql
   -- Contas marcadas com 2FA antes da Fase 0: continuam sem conseguir entrar.
   -- Depois de confirmar a identidade do titular, o suporte zera o 2FA para ele reconfigurar.
   SELECT id, email FROM "User" WHERE "twoFactorEnabled" = true;

   -- Saldo do extrato por empresa: é o que vai virar saldo de abertura.
   SELECT DISTINCT ON ("companyId") "companyId", "balanceAfterCents"
   FROM "LedgerEntry" ORDER BY "companyId", "createdAt" DESC;

   -- Cobranças aprovadas que a Asaas ainda vai ser consultada para saber a data de crédito.
   SELECT count(*) FROM "Charge"
   WHERE status IN ('APPROVED', 'PARTIALLY_REFUNDED') AND "providerPaymentId" IS NOT NULL;
   ```

   Para zerar o 2FA legado de um usuário (somente depois de confirmar a identidade):

   ```sql
   UPDATE "User" SET "twoFactorEnabled" = false, "twoFactorSecret" = NULL WHERE id = '<id>';
   ```

3. A migração é aplicada no boot da API (`prisma:deploy`), como nas etapas anteriores.

## Depois do deploy

1. **Primeiros papéis.** Um administrador de plataforma (`isPlatformAdmin`, promovido por
   SQL como hoje) ativa o próprio MFA em `/account/security` e atribui papéis em
   `POST /v1/admin/platform-roles`, confirmando com o código do aplicativo. Como ninguém
   atribui papel a si mesmo, **são necessárias pelo menos duas pessoas com MFA ativo**.
   O titular do papel também precisa ter MFA ativo.
2. **Saldo de abertura, uma vez.** Alguém com `RECONCILIATION_ANALYST` chama
   `POST /v1/admin/ledger/opening-balances` com `{ "mfaCode": "…" }`. Para cada empresa, a
   diferença entre o extrato antigo e o ledger novo entra em *a receber*, contra a conta de
   suspensão. Chamar de novo não lança nada. Faça isso logo após o deploy: até lá, a
   conciliação mostra diferença nas empresas com histórico.
3. **Liberação gradual do histórico.** O worker de reconciliação (a cada
   `RECONCILIATION_INTERVAL_MS`) consulta na Asaas, em lotes de `RECONCILIATION_BATCH_SIZE`,
   as cobranças aprovadas sem data de crédito. Quando a data existe e já passou, o líquido
   vai para *disponível*. Assim, o saldo antigo vira elegível aos poucos, e só o que a Asaas
   confirma como creditado.
4. **Conferências.** `GET /v1/admin/ledger/reconciliation` deve mostrar diferença zero, e
   `GET /v1/admin/ledger/audit-chain/verify` deve responder `valid: true`.

## Validação

| Verificação | Resultado |
|---|---|
| Testes unitários da API (`jest`) | 218/218, incluindo vetores RFC 6238 do TOTP, replay, códigos de recuperação, papéis, auditoria, lançamentos e liquidação |
| SQL da migração num Postgres real (PGlite) | 24/24: lançamento desbalanceado, moeda trocada, `UPDATE` direto de saldo, saldo negativo em conta protegida, edição e exclusão de lançamento e auditoria — todos recusados pelo banco |
| Integração ponta a ponta com o código compilado, via Prisma, num Postgres real | 22/22: aprovação sem crédito (elegível zero), crédito libera uma única vez, tarifa do processador, crédito futuro, estorno após crédito, conciliação zerada, abertura lançada uma vez e não sacável, MFA contra replay, papéis sem duplicidade, auditoria íntegra e imutável, todas as transações fechando |
| `tsc` e `nest build` da API; `next build` do painel | Sem erros |
| Telas no navegador (API simulada) | Ativação do MFA com código errado e certo, códigos de recuperação, desativação; login pedindo o código e entrando |

**Não verificado:** concorrência com várias conexões simultâneas (o PGlite usa uma única
conexão; a proteção depende de `Serializable` e do *advisory lock*, que só um Postgres real
exercita); a suíte e2e/Playwright no CI; chamadas reais à Asaas para obter a data de crédito.

## Fora desta fase

- Saques, carteiras, cotação e provedor cripto: F1 a F5, depois das decisões pendentes
  (redes, tarifas, limites, carência, prova de titularidade da carteira, provedor, retenção
  LGPD).
- Conciliação da conta de suspensão de abertura com o extrato real da Asaas.
- Contas da plataforma em USDT: o ledger já aceita a moeda, mas nenhuma conta USDT é criada
  nesta fase.
- Tela administrativa para papéis e conciliação: nesta fase, só API.
