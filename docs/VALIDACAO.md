# Relatório de validação técnica

## Verificações executadas

Com dependências locais dos pacotes `apps/api` e `apps/web`, client Prisma gerado no diretório do backend e sem `node_modules`/manifestos temporários na raiz:

| Verificação | Resultado |
|---|---|
| Prisma `validate` com `packages/database/schema.prisma` | Aprovado |
| Testes unitários da API | **118/118 aprovados**, em 16 suítes |
| Build de produção NestJS | Aprovado |
| Build de produção Next.js | Aprovado; 22 rotas geradas |
| Build da página pública de solicitação e da fila administrativa | Incluídas e tipadas no build |
| Testes unitários novos de cadastro cifrado e decisão | Aprovados |
| Testes unitários de estorno parcial/idempotente e saldo proporcional | Aprovados |

Os comandos usados foram `npm run prisma:generate --prefix apps/api`, `npm test --prefix apps/api -- --runInBand`, `npm run build --prefix apps/api` e `npm run build --prefix apps/web`. A geração Prisma está direcionada a `apps/api/node_modules/.prisma/client` para evitar conflito entre instalações do monorepo.

## Não executado nesta sandbox

A suíte E2E exige PostgreSQL e Redis reais, definidos por `TEST_DATABASE_URL` e `TEST_REDIS_URL`; não foi conectada uma base operacional nem foi aplicado nenhum `prisma migrate deploy` a um banco de terceiro. Também não foram realizadas cobranças reais nem homologação com credenciais Asaas/Getnet. Antes de produção, aplique as migrações primeiro em ambiente de teste, faça backup verificável, execute E2E e homologue estorno parcial com o PSP.

Uma resposta de rede ambígua durante estorno mantém uma reserva `pending` e bloqueia novas tentativas automáticas até a reconciliação. Essa decisão é intencional para reduzir risco de estorno duplicado; requer procedimento operacional de conferência com o PSP.
