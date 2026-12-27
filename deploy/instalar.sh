#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
#  To Mate — instalador para servidor próprio (Ubuntu 22.04/24.04 ou Debian 12)
#
#  Uso (no servidor, como root):   sudo bash instalar.sh
#
#  Instala Docker, o programa, a base de dados PostgreSQL e o HTTPS (Let's Encrypt),
#  e deixa ligadas a atualização automática (de 10 em 10 minutos) e as cópias de
#  segurança diárias. Pode correr-se outra vez sem perder dados.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

DIR=/opt/tomate
ORIGEM="$(cd "$(dirname "$0")" && pwd)"
IMAGEM_PADRAO="ghcr.io/ctzck88y5j-eng/ffs-lg:producao"

[ "$(id -u)" = 0 ] || { echo "Corra como root: sudo bash instalar.sh"; exit 1; }
. /etc/os-release
case "$ID" in ubuntu | debian) ;; *) echo "Sistema $ID não suportado (use Ubuntu ou Debian)"; exit 1 ;; esac

pergunta() { # pergunta VAR "texto" [valor por omissão]
  local atual="${!1:-${3:-}}" r
  read -r -p "$2${atual:+ [$atual]}: " r </dev/tty
  printf -v "$1" '%s' "${r:-$atual}"
}

echo
echo "== To Mate · instalação no servidor =="
[ -f "$DIR/.env" ] && { set -a; . "$DIR/.env"; set +a; echo "(instalação existente encontrada: os valores atuais aparecem entre parênteses retos)"; }

pergunta DOMAIN "Domínio do programa (ex.: erp.empresa.pt), já apontado para este servidor"
pergunta EMAIL "E-mail para o certificado HTTPS e avisos"
# A imagem do programa é pública: o utilizador e o token do GitHub só são precisos se ela passar a privada
GHCR_USER="${GHCR_USER:-}"
GHCR_TOKEN="${GHCR_TOKEN:-}"
pergunta SOFTWARE_PRODUCER_TAX_ID "NIF do produtor do software" "${SOFTWARE_PRODUCER_TAX_ID:-}"
echo "Leitura automática das linhas das faturas de fornecedores (opcional): chave da API Claude,"
echo "criada em console.anthropic.com › API Keys. Sem ela lê-se só o código QR da AT."
read -r -s -p "Chave da API Claude (não aparece no ecrã; Enter mantém a atual ou deixa sem): " NOVA_CHAVE_IA </dev/tty; echo
ANTHROPIC_API_KEY="${NOVA_CHAVE_IA:-${ANTHROPIC_API_KEY:-}}"
unset NOVA_CHAVE_IA
IMAGE="${IMAGE:-$IMAGEM_PADRAO}"
[ -n "$DOMAIN" ] && [ -n "$EMAIL" ] || { echo "Domínio e e-mail são obrigatórios."; exit 1; }

echo "== 1/6 Docker"
if ! docker compose version >/dev/null 2>&1; then
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl gnupg cron >/dev/null
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/$ID/gpg" | gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" >/etc/apt/sources.list.d/docker.list
  apt-get update -qq
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-compose-plugin >/dev/null
fi
systemctl enable --now docker cron >/dev/null 2>&1 || true
timedatectl set-timezone Europe/Lisbon 2>/dev/null || true

echo "== 2/6 Ficheiros em $DIR"
mkdir -p "$DIR"/{dados,chaves,copias}
for f in docker-compose.yml Caddyfile atualizar.sh copia-seguranca.sh repor-copia.sh instalar.sh; do
  [ "$ORIGEM/$f" -ef "$DIR/$f" ] || install -m 0755 "$ORIGEM/$f" "$DIR/$f"
done
chmod 0644 "$DIR/docker-compose.yml" "$DIR/Caddyfile"
chmod 0700 "$DIR/chaves" "$DIR/copias"

echo "== 3/6 Configuração"
DB_PASSWORD="${DB_PASSWORD:-$(openssl rand -hex 24)}"
JWT_SECRET="${JWT_SECRET:-$(openssl rand -hex 48)}"
umask 077
cat >"$DIR/.env" <<CONF
# Gerado por instalar.sh em $(date '+%F %T'). Guarde uma cópia deste ficheiro em local seguro.
DOMAIN=$DOMAIN
EMAIL=$EMAIL
IMAGE=$IMAGE
DB_PASSWORD=$DB_PASSWORD
JWT_SECRET=$JWT_SECRET
CORS_ORIGIN=https://$DOMAIN
DEMO_DATA=false
FISCAL_STRICT=${FISCAL_STRICT:-true}
SOFTWARE_PRODUCER_TAX_ID=$SOFTWARE_PRODUCER_TAX_ID
SIGNING_KEY_VERSION=${SIGNING_KEY_VERSION:-1}
AT_CERTIFICATE_NUMBER=${AT_CERTIFICATE_NUMBER:-}
GOOGLE_MAPS_API_KEY=${GOOGLE_MAPS_API_KEY:-}
ANTHROPIC_API_KEY=${ANTHROPIC_API_KEY:-}
SMTP_HOST=${SMTP_HOST:-}
SMTP_PORT=${SMTP_PORT:-587}
SMTP_USER=${SMTP_USER:-}
SMTP_PASS=${SMTP_PASS:-}
SMTP_FROM=${SMTP_FROM:-}
CONF
umask 022

echo "== 4/6 Acesso à imagem do programa"
if [ -n "$GHCR_TOKEN" ]; then
  echo "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin >/dev/null
fi
unset GHCR_TOKEN

echo "== Chave de assinatura dos documentos (RSA 1024 bits)"
if [ ! -s "$DIR/chaves/private.pem" ]; then
  openssl genrsa -out "$DIR/chaves/private.pem" 1024 2>/dev/null
  openssl rsa -in "$DIR/chaves/private.pem" -pubout -out "$DIR/chaves/public.pem" 2>/dev/null
  chmod 0600 "$DIR/chaves/private.pem"
  CHAVE_NOVA=1
fi
[ -s "$DIR/chaves/public.pem" ] || openssl rsa -in "$DIR/chaves/private.pem" -pubout -out "$DIR/chaves/public.pem" 2>/dev/null
chmod 0644 "$DIR/chaves/public.pem"
# o programa corre sem privilégios no contentor: tem de conseguir ler a chave
chown -R 1000:1000 "$DIR/chaves" 2>/dev/null || true

echo "== Firewall (só SSH, HTTP e HTTPS) e proteção contra tentativas de entrada"
apt-get install -y -qq ufw fail2ban >/dev/null 2>&1 || true
if command -v ufw >/dev/null; then
  ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
  ufw --force enable >/dev/null
fi
systemctl enable --now fail2ban >/dev/null 2>&1 || true

echo "== 5/6 Arranque"
cd "$DIR"
docker compose pull -q || { echo "Não foi possível descarregar a imagem $IMAGE. Confirme a ligação à internet do servidor e corra outra vez."; exit 1; }
docker compose up -d
printf 'A aguardar o programa'
for i in $(seq 1 60); do
  if docker compose exec -T app node -e "fetch('http://localhost:3000/api/auth/version').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then ok=1; break; fi
  printf '.'; sleep 5
done; echo
[ "${ok:-}" = 1 ] || { echo "O programa não arrancou. Veja: cd $DIR && docker compose logs app"; exit 1; }

echo "== 6/6 Tarefas automáticas"
cat >/etc/cron.d/tomate <<CRON
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
# Atualização automática do programa (verifica de 10 em 10 minutos)
*/10 * * * * root $DIR/atualizar.sh >> /var/log/tomate-atualizacoes.log 2>&1
# Cópia de segurança diária às 02:30
30 2 * * * root $DIR/copia-seguranca.sh >> /var/log/tomate-copias.log 2>&1
CRON
"$DIR/copia-seguranca.sh" instalacao >/dev/null

echo
echo "✅ Instalado. Abra https://$DOMAIN"
echo "   Na primeira entrada crie o utilizador administrador e a empresa."
echo
if [ "${CHAVE_NOVA:-}" = 1 ]; then
  echo "   🔑 Foi criada a chave de assinatura dos documentos em $DIR/chaves/."
  echo "      GUARDE UMA CÓPIA de private.pem fora do servidor: se se perder, não se pode recuperar."
  echo "      A chave pública (para o pedido de certificação à AT) é:"
  echo
  cat "$DIR/chaves/public.pem"
fi
echo
echo "   Atualizações: automáticas · registo em /var/log/tomate-atualizacoes.log"
echo "   Cópias:       $DIR/copias · copie-as também para fora do servidor."
