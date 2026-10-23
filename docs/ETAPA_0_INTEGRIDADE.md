# Etapa 0 — integridade financeira e segurança

Correções críticas encontradas na auditoria de 16/10/2026. Nenhuma funcionalidade nova:
o objetivo é que o ledger reflita o dinheiro real e que nenhum caminho permita saldo
duplicado, evento perdido ou acesso indevido.

## O que mudou

| Item | Antes | Agora |
|---|---|---|
| Máquina de estados (`charges.service.ts`) | Qualquer status → qualquer status. `APPROVED → PENDING → APPROVED` liquidava duas vezes. | `ALLOWED_TRANSITIONS`: depois de liquidada, a cobrança não volta a estado pré-liquidação. Transição recusada vira `AuditLog` `charge.transition_rejected`. |
| Liquidação | Sem proteção contra repetição. | Checagem prévia + `Transaction.idempotencyKey` único (`charge:<id>:settlement`). |
| Estorno/chargeback do provider | Mudava só o status; o saldo ficava inflado. | `REFUNDED` debita o líquido ainda creditado; `CHARGEBACK` debita ao abrir; `CHARGEBACK → APPROVED` (disputa revertida) credita de volta. `PARTIALLY_REFUNDED` não lança por estimativa: gera `ledger.review_required`. |
| Webhooks (`provider-webhooks.controller.ts`) | Lock no Redis gravado antes do processamento: falha + reenvio = evento perdido. | Deduplicação só por `IncomingWebhookEvent.processed`, gravado após sucesso. Lock curto por cobrança, sempre liberado. Payload da primeira entrega preservado. |
| Autenticação de webhook | `ALLOW_SANDBOX_WEBHOOK=true` sem token aceitava qualquer chamada, inclusive em produção. Comparação não constante. | Em `NODE_ENV=production` a flag é ignorada. Token comparado por `timingSafeEqual` sobre SHA-256. Webhook do simulador exige opt-in fora de produção. |
| Estorno manual | Provider chamado sem lock: dois cliques = dois estornos no provider. | Lock por cobrança antes da chamada externa. Se o webhook chegou primeiro, devolve sucesso sem duplicar. Falha do ledger após o provider gera `charge.refund_ledger_pending`. |
| Status da empresa | Nunca verificado. | `@RequireOperationalCompany`: `SUSPENDED`/`BLOCKED` não criam cobrança, não estornam, não simulam e não emitem/rotacionam chaves. `PENDING_KYB` continua operando (decisão de 16/10). Cancelamento e leituras seguem liberados. |
| API Keys | `DEVELOPER` emitia chave de produção com `charges:write` (estorno). Chave `SANDBOX` operava contra o provider real. | `DEVELOPER` só emite/rotaciona/revoga chaves `SANDBOX`. Com pagamentos em produção, chave `SANDBOX` é recusada. |
| E-mail | Links de redefinição/verificação iam para o log. Nome sem escape no HTML. | Em produção o corpo nunca é logado. Nome escapado. |
| 2FA | Qualquer código era aceito. | Conta com 2FA marcado falha fechado até a validação TOTP existir (hoje nenhuma conta consegue ativar 2FA). |
| Saldo | `balanceAfterCents` em `INTEGER` (estoura acima de R$ 21,47 mi). | `BIGINT`; a API continua devolvendo `number`. |

## Migração `20261016120000_financial_integrity`

Aditiva: adiciona `Transaction.idempotencyKey` (nulo nas linhas antigas), dois índices e
converte `LedgerEntry.balanceAfterCents` para `BIGINT`. O SQL coincide com
`prisma migrate diff` entre o schema anterior e o atual. O `Dockerfile` aplica migrações
no boot da API (`prisma:deploy`).

## Antes do deploy: diagnóstico dos dados existentes

As correções valem daqui para frente. Dados gravados antes podem conter os efeitos dos
bugs corrigidos. Rode estas consultas **somente leitura** no banco do ambiente antes de
publicar, e trate qualquer linha retornada como conciliação manual:

```sql
-- Cobranças liquidadas mais de uma vez (C2)
SELECT "chargeId", COUNT(*) AS liquidacoes, SUM("netAmountCents") AS liquido_total
FROM "Transaction" WHERE type = 'charge'
GROUP BY "chargeId" HAVING COUNT(*) > 1;

-- Estornos/chargebacks do provider sem débito no ledger (C3)
SELECT c.id, c.status, c."amountCents"
FROM "Charge" c
WHERE c.status IN ('REFUNDED', 'PARTIALLY_REFUNDED', 'CHARGEBACK')
  AND NOT EXISTS (
    SELECT 1 FROM "Transaction" t
    WHERE t."chargeId" = c.id AND t.type IN ('refund', 'chargeback')
  );

-- Webhooks marcados como processados sem ter sido aplicados (C5): eventos cujo
-- status não chegou à cobrança. Conferir manualmente com o painel do provider.
SELECT w."idempotencyKey", w."eventType", w."receivedAt"
FROM "IncomingWebhookEvent" w
WHERE w.processed = true
ORDER BY w."receivedAt" DESC
LIMIT 200;
```

## Fora desta etapa

- **Liquidação real (C4):** `CONFIRMED` (cartão autorizado) e `RECEIVED` continuam virando
  `APPROVED` e creditando saldo imediatamente; a taxa segue o placeholder de 2,5%. Separar
  saldo pendente de disponível muda a semântica do dashboard e depende das decisões da
  Etapa 1.
- **Estorno parcial:** o valor não é lido do payload do provider; fica sinalizado para revisão.
- **Repositório público com dados pessoais** (`relatorios/*.png`, PDF na raiz): exige decisão
  do responsável (tornar privado, remover arquivos, reescrever histórico).
- Retry de transações `Serializable`, detecção de reuso de refresh token, revogação de
  sessões na troca de senha, `trust proxy` do rate limit — itens de severidade média.
