# Implantação no VPS da Hostinger

O que foi visto na conta em 22/10/2026:
- **VPS:** `srv2040648.hstgr.cloud` (KVM 2, Ubuntu 26.04, IP `179.236.252.117`), com 21 GB de 100 GB de
  disco em uso. O Gerenciador Docker do hPanel não está instalado; o Docker em si não pôde ser conferido.
  Um Caddy já responde na porta 80 do IP.
- **brismarp.com.br:** aponta para a hospedagem compartilhada (`77.37.127.168`) e serve um site PHP com
  login, que parece ser o sistema antigo.
- O hPanel avisa que restam **9 dias para renovar** o domínio brismarp.com.br.

Por isso, a plataforma nova entra em **subdomínios**. O site atual continua no ar até você decidir trocar:

| Endereço | Serviço |
|---|---|
| `https://app.brismarp.com.br` | painel, checkout público em `/pay/<código>` |
| `https://api.brismarp.com.br` | API (`/v1/...`) |

## Passo a passo

1. **DNS** (hPanel, Domínios, brismarp.com.br, DNS): crie dois registros `A`. Use `app` → `179.236.252.117`
   e `api` → `179.236.252.117`. Não mexa no registro `@`, que é o do site atual.
2. **Código no GitHub:** o `deploy.sh` baixa o branch `feat/painel-marketplace-afiliados`, que precisa estar
   publicado no repositório.
3. **No VPS** (hPanel, VPS, Web console), como root:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/Brismarp/brismarp-pay/feat/painel-marketplace-afiliados/infra/deploy/hostinger-vps/deploy.sh -o /root/deploy-brismarp.sh
   bash /root/deploy-brismarp.sh --configure-caddy
   ```

   O script:
   - instala Docker e Git, se faltarem;
   - baixa o código em `/opt/brismarp-pay`;
   - cria o `.env` com segredos aleatórios, que não aparecem na tela;
   - sobe Postgres, Redis, API, worker e painel, e confere se a API respondeu;
   - com `--configure-caddy`, acrescenta `app.` e `api.` ao Caddy, guardando cópia do arquivo antigo e
     voltando a ela se a configuração não validar.
4. **Primeiro acesso:** crie a conta em `https://app.brismarp.com.br/register`. Depois, promova o primeiro
   administrador da plataforma pelo banco, como no README principal:

   ```bash
   cd /opt/brismarp-pay/infra/deploy/hostinger-vps
   docker compose exec postgres psql -U brismar -d brismar_pay -c "UPDATE \"User\" SET \"isPlatformAdmin\" = true WHERE email = 'seu-email@empresa.com';"
   ```

5. Siga os passos pós-deploy da Fase 0 em `docs/SAQUES_USDT_F0.md`: MFA dos administradores, papéis e saldo
   de abertura.

Para atualizar depois de novos commits, rode `bash /root/deploy-brismarp.sh` de novo. O banco e o `.env` são
mantidos.

## Como a plataforma sobe

- Os pagamentos começam **simulados** (`PAYMENT_PROVIDER=mock`) e não movimentam dinheiro. Para ligar a
  Asaas:
  1. Edite `/opt/brismarp-pay/infra/deploy/hostinger-vps/.env` no próprio servidor e cole `ASAAS_API_KEY`,
     `ASAAS_BASE_URL` e `ASAAS_WEBHOOK_TOKEN`.
  2. Troque `PAYMENT_PROVIDER=asaas`.
  3. Rode `docker compose --env-file .env up -d`.

  Comece pelo sandbox da Asaas.
- O cartão digitado no checkout fica desligado com a Asaas de produção até `CHECKOUT_TRANSPARENT_CARD_ENABLED=true`,
  que só deve ser ligado depois da certificação PCI DSS (`docs/CHECKOUT_TRANSPARENTE.md`).
- Sem `SMTP_HOST`, os e-mails de verificação e de troca de senha não são enviados.
- Banco e Redis não ficam expostos na internet. Painel e API escutam só em `127.0.0.1`, atrás do Caddy.

## Conferir e desfazer

```bash
cd /opt/brismarp-pay/infra/deploy/hostinger-vps
docker compose ps
docker compose logs -f api
docker compose down                      # para tudo, mantendo o banco
cp /etc/caddy/Caddyfile.bak-brismarp /etc/caddy/Caddyfile && systemctl reload caddy   # desfaz o Caddy
```
