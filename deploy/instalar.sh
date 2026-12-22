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
pergunta GHCR_USER "Utilizador do GitHub"
read -r -s -p "Token do GitHub com permissão read:packages (não aparece no ecrã; Enter mantém o atual): " GHCR_TOKEN </dev/tty; echo
pergunta SOFTWARE_PRODUCER_TAX_ID "NIF do produtor do software" "${SOFTWARE_PRODUCER_TAX_ID:-}"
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
CONF
umask 022

echo "== 4/6 Acesso à imagem do programa"
if [ -n "$GHCR_TOKEN" ]; then
  echo "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin >/dev/null
fi
unset GHCR_TOKEN

echo "== 5/6 Arranque"
cd "$DIR"
docker compose pull -q || { echo "Não foi possível descarregar a imagem $IMAGE. Confirme o utilizador e o token do GitHub (read:packages) e corra outra vez."; exit 1; }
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
if command -v ufw >/dev/null && ufw status | grep -q active; then ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; fi
"$DIR/copia-seguranca.sh" instalacao >/dev/null

echo
echo "✅ Instalado. Abra https://$DOMAIN"
echo "   Na primeira entrada crie o utilizador administrador e a empresa."
echo
echo "   Chave de assinatura: coloque a chave privada do produtor em $DIR/chaves/private.pem"
echo "   e reinicie (cd $DIR && docker compose restart app). Sem ela, o programa gera uma chave"
echo "   de desenvolvimento, que não serve para documentos reais."
echo
echo "   Atualizações: automáticas · registo em /var/log/tomate-atualizacoes.log"
echo "   Cópias:       $DIR/copias · copie-as também para fora do servidor."
