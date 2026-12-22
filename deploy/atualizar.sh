#!/usr/bin/env bash
# Verifica se há uma versão nova do programa e, se houver, faz cópia de segurança e atualiza.
# Corre sozinho de 10 em 10 minutos (cron). Pode correr-se à mão: sudo /opt/tomate/atualizar.sh
set -euo pipefail
cd "$(dirname "$0")"
set -a; . ./.env; set +a
exec 9>/tmp/tomate-atualizar.lock
flock -n 9 || exit 0

antes=$(docker image inspect -f '{{.Id}}' "$IMAGE" 2>/dev/null || echo nenhuma)
docker compose pull -q app
depois=$(docker image inspect -f '{{.Id}}' "$IMAGE")
if [ "$antes" = "$depois" ] && [ -n "$(docker compose ps -q --status running app)" ]; then
  exit 0
fi

echo "$(date '+%F %T') nova versão encontrada"
./copia-seguranca.sh antes-de-atualizar
docker compose up -d app
for i in $(seq 1 60); do
  if docker compose exec -T app node -e "fetch('http://localhost:3000/api/auth/version').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
    echo "$(date '+%F %T') atualizado: $(docker compose exec -T app node -e "fetch('http://localhost:3000/api/auth/version').then(r=>r.json()).then(v=>console.log(v.build))")"
    docker image prune -f >/dev/null
    exit 0
  fi
  sleep 5
done
echo "$(date '+%F %T') ERRO: o programa não arrancou depois da atualização. Veja: docker compose logs app" >&2
exit 1
