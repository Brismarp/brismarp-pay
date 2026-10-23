# Marketplace, Integrações, Rastreamento e gráficos da visão geral

Mudanças de 21/10/2026 no painel da empresa. Elas vieram junto com o novo visual do painel, que segue o da
landing.

## O que existe

| Aba | O que faz | Onde |
|---|---|---|
| **Visão geral: Desempenho** | Colunas de volume aprovado ou de cobranças aprovadas por dia, no dia de Brasília, com dica ao passar o mouse, versão em tabela e volume por meio de pagamento. Usa o mesmo período (7, 30 ou 90 dias) do resto da tela. | `GET /v1/companies/:id/dashboard/timeseries?from&to` (até 366 dias) |
| **Integrações** | O catálogo que antes estava em Marketplace: API REST, Pix, boleto, sandbox e o que está em avaliação. | `/integrations` (só tela) |
| **Rastreamento** | Cadastro de Utmify, Meta (pixel e API de Conversões), Google (GA4 e Google Ads) e TikTok. Cada token é cifrado com AES-256-GCM; a tela só mostra os 4 últimos caracteres. | `GET/PUT/DELETE /v1/companies/:id/tracking-integrations/:provider` |
| **Marketplace** | Vitrine de infoprodutos compartilhada entre as empresas. A produtora cadastra o produto, a comissão (1% a 80%) e se aprova cada afiliado ou aprova na hora. Outras empresas pedem afiliação e recebem um código. A comissão fica gravada no valor do dia do pedido. | `/v1/companies/:id/products`, `/marketplace`, `/affiliations`, `/affiliation-requests` |

Empresas suspensas ou bloqueadas somem da vitrine e não fazem alterações (`@RequireOperationalCompany`).
Cada ação fica registrada no `AuditLog`.

## O que ainda não existe, de propósito

- **Envio de eventos para as plataformas de rastreamento.** Só a configuração é salva; a tela avisa o
  cliente. Ativar o envio exige testar com contas reais de cada plataforma e decidir quais dados do
  comprador seguem para elas (LGPD: e-mail e telefone vão com hash SHA-256 para Meta e TikTok).
- **Venda pelo link do afiliado e repasse da comissão.** Dependem de um checkout público de infoprodutos
  e de decisões financeiras ainda abertas: quem paga a tarifa, quando a comissão fica disponível e como
  estorno e chargeback devolvem comissão já paga. Quando existir, o repasse passa pelo ledger de partidas
  dobradas da Fase 0.
- **Entrega do infoproduto ao comprador** (área de membros ou link de acesso).

## Antes do deploy

1. Configurar `BRISMAR_PAY_INTEGRATIONS_ENCRYPTION_KEY` (gere com `openssl rand -hex 32`, separada das outras
   chaves). Sem ela, salvar um token responde 503 e nada é gravado. Trocar a chave obriga os clientes a colar
   os tokens de novo.
2. A migração `20261021140000_tracking_marketplace` é aditiva: só cria tipos, tabelas, índices e as faixas
   de preço e comissão (`CHECK`).

## Validação

- API: 235/235 testes unitários, `tsc` e `nest build` sem erros.
- Postgres real (PGlite) com todas as migrações e o código compilado: 15/15 verificações. Entre elas: a
  cobrança das 23h de Brasília cai no dia local, o token fica cifrado e não volta na listagem, um rascunho
  não aparece na vitrine, a comissão do pedido não muda quando a produtora altera a do produto, a afiliada
  não decide o próprio pedido, o banco recusa comissão acima de 80% e uma produtora bloqueada some da vitrine.
  A integração da Fase 0 continua 22/22.
- Painel: `tsc` e `next build` sem erros; telas conferidas no navegador com uma API simulada.
