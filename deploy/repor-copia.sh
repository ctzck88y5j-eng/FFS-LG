#!/usr/bin/env bash
# Repõe uma cópia de segurança. ATENÇÃO: substitui todos os dados atuais.
# Uso: sudo /opt/tomate/repor-copia.sh copias/diarias/tomate-AAAAMMDD-HHMM.sql.gz
set -euo pipefail
cd "$(dirname "$0")"
f="${1:?indique o ficheiro da cópia}"
[ -f "$f" ] || { echo "Não encontro $f"; exit 1; }
read -r -p "Isto substitui TODOS os dados atuais pelos de $f. Escreva REPOR para continuar: " ok
[ "$ok" = "REPOR" ] || exit 1
./copia-seguranca.sh antes-de-repor
docker compose stop app
docker compose exec -T db psql -U erp -d postgres -c "drop database erp with (force)" -c "create database erp owner erp"
gunzip -c "$f" | docker compose exec -T db psql -q -U erp -d erp
docker compose start app
echo "Cópia reposta."
