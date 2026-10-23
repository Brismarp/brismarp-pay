#!/usr/bin/env bash
# Implanta ou atualiza a Brismarp Pay no VPS (Ubuntu), como root.
#
#   bash deploy.sh                      # sobe ou atualiza os contêineres
#   bash deploy.sh --configure-caddy    # também acrescenta app./api. ao Caddy do servidor
#
# Não apaga dados: o banco fica no volume postgres_data e o .env existente é mantido.
set -euo pipefail

BRANCH="${BRANCH:-feat/painel-marketplace-afiliados}"
REPO="${REPO:-https://github.com/Brismarp/brismarp-pay.git}"
APP_DIR="${APP_DIR:-/opt/brismarp-pay}"
DEPLOY_DIR="$APP_DIR/infra/deploy/hostinger-vps"
CONFIGURE_CADDY=false
[ "${1:-}" = "--configure-caddy" ] && CONFIGURE_CADDY=true

say() { printf '\n==> %s\n' "$*"; }

say "Conferindo Docker e Git"
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  apt-get update
  apt-get install -y docker.io docker-compose-v2
  systemctl enable --now docker
fi
command -v git >/dev/null || apt-get install -y git

say "Baixando o código ($BRANCH)"
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" fetch --depth 1 origin "$BRANCH"
  git -C "$APP_DIR" checkout -B "$BRANCH" FETCH_HEAD
else
  git clone --depth 1 --branch "$BRANCH" "$REPO" "$APP_DIR"
fi
cd "$DEPLOY_DIR"

if [ ! -f .env ]; then
  say "Criando .env com segredos novos (não são exibidos)"
  cp env.example .env
  for var in POSTGRES_PASSWORD BRISMAR_PAY_DOCUMENT_ENCRYPTION_KEY BRISMAR_PAY_MFA_ENCRYPTION_KEY BRISMAR_PAY_INTEGRATIONS_ENCRYPTION_KEY; do
    sed -i "s|^$var=.*|$var=$(openssl rand -hex 32)|" .env
  done
  sed -i "s|^JWT_SECRET=.*|JWT_SECRET=$(openssl rand -hex 64)|" .env
  chmod 600 .env
else
  say "Mantendo o .env que já existe"
fi

say "Construindo e subindo os contêineres (a primeira vez leva alguns minutos)"
docker compose --env-file .env up -d --build

say "Esperando a API responder"
for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:3001/v1/health >/dev/null 2>&1; then
    curl -fsS http://127.0.0.1:3001/v1/health; echo
    break
  fi
  sleep 3
done
curl -fsS -o /dev/null http://127.0.0.1:3000/login && echo "Painel respondendo em 127.0.0.1:3000" || echo "Painel ainda subindo; confira com: docker compose logs web"

if $CONFIGURE_CADDY; then
  CADDYFILE=/etc/caddy/Caddyfile
  if ! systemctl is-active --quiet caddy || [ ! -f "$CADDYFILE" ]; then
    echo "Caddy do sistema não encontrado em $CADDYFILE. Configure o proxy manualmente (veja README.md)."
    exit 1
  fi
  APP_DOMAIN=$(grep '^APP_DOMAIN=' .env | cut -d= -f2)
  if grep -q "^$APP_DOMAIN {" "$CADDYFILE"; then
    say "Caddy já tem $APP_DOMAIN; nada a acrescentar"
  else
    say "Acrescentando app. e api. ao Caddy (cópia de segurança em $CADDYFILE.bak-brismarp)"
    cp "$CADDYFILE" "$CADDYFILE.bak-brismarp"
    printf '\n' >> "$CADDYFILE"
    cat Caddyfile.brismarp >> "$CADDYFILE"
    if caddy validate --config "$CADDYFILE" --adapter caddyfile; then
      systemctl reload caddy
    else
      echo "Configuração inválida: restaurando a cópia anterior."
      cp "$CADDYFILE.bak-brismarp" "$CADDYFILE"
      exit 1
    fi
  fi
fi

say "Pronto. Estado dos contêineres:"
docker compose ps
