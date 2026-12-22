#!/usr/bin/env bash
# Cópia de segurança da base de dados para /opt/tomate/copias.
# Guarda as diárias 30 dias e a do dia 1 de cada mês durante 10 anos (prazo legal de conservação).
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p copias/diarias copias/mensais
nome="tomate-$(date +%Y%m%d-%H%M)${1:+-$1}.sql.gz"
docker compose exec -T db pg_dump -U erp -d erp --no-owner | gzip -9 > "copias/diarias/$nome"
[ "$(date +%d)" = "01" ] && [ -z "${1:-}" ] && cp "copias/diarias/$nome" copias/mensais/
find copias/diarias -name '*.sql.gz' -mtime +30 -delete
find copias/mensais -name '*.sql.gz' -mtime +3660 -delete
echo "$(date '+%F %T') cópia feita: copias/diarias/$nome"
