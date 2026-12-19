#!/bin/bash
# Corre uma vez, quando o ambiente é criado: dependências, base de dados e dados de demonstração.
set -e
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
sudo corepack enable
corepack prepare pnpm@10.28.0 --activate
pnpm install
[ -f apps/api/.env ] || sed 's#^DATABASE_URL=.*#DATABASE_URL=postgres://erp:erp@db:5432/erp#' apps/api/.env.example > apps/api/.env
for i in $(seq 1 30); do (echo > /dev/tcp/db/5432) 2>/dev/null && break; sleep 1; done
pnpm db:migrate
pnpm --filter @erp/api db:seed -- --demo
