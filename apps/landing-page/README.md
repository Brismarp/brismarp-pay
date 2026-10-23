# Brismarp Pay — landing page

Site institucional em Next.js + React + TypeScript, com exportação totalmente estática. Não usa API própria, banco de dados, autenticação, cookies de sessão ou variáveis de ambiente.

Os botões de cadastro e login direcionam para `https://app.brismarppay.com.br`. O contato abre o cliente de e-mail do visitante.

A página mostra que cada cobrança guarda o histórico inteiro, como no sistema real. Em "A vida de uma cobrança" o visitante escolhe meio, valor e parcelas e vê o ciclo da cobrança e o pedido equivalente à API (`app/charge-slip.tsx`), sem executar requisições. As telas do painel em "Painel" (`app/panel-row.tsx`) reproduzem telas reais de `apps/web` com dados de exemplo.

As fotografias e o vídeo em `public/acervo/` vêm de acervos abertos (Wikimedia Commons e Flickr). Origem, autor e licença de cada arquivo estão em `public/acervo/credits.json`, e os créditos aparecem no rodapé. Elas mostram o mundo dos pagamentos (maquininhas, boletos, celular, servidores), nunca clientes ou equipamentos da Brismarp. O vídeo é um trecho recortado, sem áudio e sem o logotipo da emissora. Ao trocar uma imagem, atualize os dois lugares.

## Desenvolvimento

```bash
cd apps/landing-page
npm ci
npm run dev
```

Acesse http://localhost:3002. O app web continua na porta 3000.

## Verificação e build

```bash
npm run build
npm run check
```

O build produz `out/`, que pode ser hospedado em qualquer servidor estático. Não é necessário `next start` ou processo Node em produção.

## Vercel

Crie um projeto separado com Root Directory `apps/landing-page`, framework Next.js e Build Command `npm run build`. Não configure variáveis de banco ou URL de backend. Em hospedagens estáticas genéricas, publique o diretório `out/`.

A pasta antiga era um projeto React/Vite com Express, tRPC, MySQL/Drizzle e contas próprias. Essa estrutura foi removida; contas, análise de empresa e operação de pagamentos pertencem a `apps/web` e `apps/api`.
