# Checkout transparente

Aba **Checkout** no painel (21/10/2026). A empresa cria links de pagamento para os produtos do Marketplace e
personaliza:
- título e subtítulo;
- cor de destaque, logotipo e banner;
- texto de garantia e página de obrigado;
- formas de pagamento e parcelamento.

O comprador paga em `/pay/<código>` sem criar conta: Pix e boleto na mesma página, e cartão digitado na própria
página.

## Como funciona

| Parte | Onde |
|---|---|
| Links da empresa | `GET/POST/PATCH /v1/companies/:id/checkout-links` (OWNER e ADMIN alteram) |
| Página pública | `GET /v1/public/checkout/:slug`: produto, preço e personalização |
| Pedido | `POST /v1/public/checkout/:slug/orders`: cria ou reaproveita o cliente pelo CPF/CNPJ e cria a cobrança pelo mesmo `ChargesService` do painel, com origem `checkout` |
| Acompanhar | `GET /v1/public/checkout/orders/:id` com o cabeçalho `X-Order-Token`; o banco guarda só o SHA-256 do token |
| Afiliado | `/pay/<código>?ref=<código-do-afiliado>`: a venda fica ligada à afiliação aprovada do mesmo produto. O repasse da comissão ainda não é automático. |

O preço vem sempre do produto, nunca do navegador. A mesma chave de pedido não cria uma segunda cobrança.

## Cartão: o que a Brismarp passa a ter de cumprir

Com o cartão digitado na página da Brismarp, número, validade e CVV passam pelos servidores da Brismarp a
caminho da Asaas. Isso coloca a Brismarp no escopo do **PCI DSS (SAQ D de prestador de serviço)**. O código
foi escrito para isso, mas a certificação é um processo à parte. Ela envolve:
- avaliação por auditor;
- varreduras trimestrais de rede;
- política de chaves e acessos;
- segmentação da infraestrutura.

O que o código já garante (testado):
- O número e o CVV ficam só na memória da requisição e seguem direto para a Asaas. Eles nunca são gravados nem
  registrados em log, auditoria, histórico da cobrança ou pedido. A integração com Postgres real procura os dois
  em todas as tabelas e não encontra.
- O token de cartão que a Asaas devolve é descartado, tanto na criação quanto nos webhooks. Fica só a bandeira e
  os 4 últimos dígitos.
- A chamada de cartão à Asaas **não é repetida** quando dá tempo esgotado, para não cobrar duas vezes.
- Antes de chamar a Asaas, a API confere o número (Luhn), a validade, o CVV, o CEP, o número do endereço e o
  CPF/CNPJ.
- Os pedidos públicos têm limite por IP (6 por minuto). Depois de 3 cartões recusados no mesmo IP e link, o
  cartão fica bloqueado por 1 hora, contra teste de cartões roubados.
- Na página, número, validade e CVV são apagados depois do envio. Nada vai para o armazenamento do navegador.

**Liberação em produção:** com pagamentos reais (Asaas de produção), o cartão só aparece no checkout se
`CHECKOUT_TRANSPARENT_CARD_ENABLED=true`. Ligue a variável só depois da certificação PCI DSS. No sandbox, o
cartão já funciona. Pix e boleto não dependem dela.

## Antes do deploy

1. `TRUST_PROXY_HOPS=1` no Railway (um proxy na frente da API). Sem isso, a API vê o IP do proxy:
   - o limite por IP passa a valer para todos os compradores juntos;
   - a Asaas recebe um IP errado na análise antifraude do cartão.
2. `CORS_ALLOWED_ORIGINS` precisa incluir o domínio onde o painel e a página `/pay` são servidos (é o mesmo app).
3. A migração `20261021160000_checkout_links` é aditiva. Ela cria `CheckoutLink` e `CheckoutOrder` e as
   faixas de parcelamento (1 a 12) e de formas de pagamento (ao menos uma).
4. A API precisa estar atrás de HTTPS, como já está no Railway.

## Ainda não feito

- Repasse automático da comissão do afiliado: depende das decisões financeiras listadas em
  `MARKETPLACE_RASTREAMENTO.md`.
- E-mail de confirmação ao comprador e entrega do produto (área de membros ou link de acesso). A página diz só
  que o pagamento foi confirmado e leva à página de obrigado, se houver.
- Desafio anti-robô (captcha) no pedido. O limite por IP e o bloqueio por recusas são a proteção atual.
- Envio dos eventos de compra para os pixels configurados em Rastreamento.

## Validação

- API: 248/248 testes. Entre eles:
  - o cartão não aparece em metadados, pedido nem resposta;
  - o token da Asaas é descartado, inclusive no webhook;
  - a chamada de cartão não é repetida;
  - o cartão some da página em produção sem a liberação;
  - o bloqueio por recusas funciona;
  - o token do pedido é obrigatório.
- Postgres real (PGlite) com o código compilado e o provedor simulado: 15/15. Inclui Pix, cartão aprovado e
  recusado, bloqueio após 3 recusas, pedido repetido sem cobrança dupla, afiliado ligado à venda, busca do
  cartão em todas as tabelas, faixas no banco e link pausado.
- Painel: `tsc` e `next build` sem erros. Telas conferidas no navegador com API simulada: editor com
  pré-visualização, Pix até "pagamento aprovado", cartão recusado e celular.
- **Não verificado:** cartão contra a Asaas sandbox de verdade (sem credenciais neste ambiente) e
  concorrência com várias conexões.
