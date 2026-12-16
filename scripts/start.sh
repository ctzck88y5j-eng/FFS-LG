#!/bin/sh
# Arranque em produção: migrações, dados de referência (e demonstração, se DEMO_DATA=true), servidor.
set -e
cd "$(dirname "$0")/../apps/api"
npx tsx src/database/migrate.ts
if [ "$DEMO_DATA" = "true" ]; then npx tsx src/database/seed.ts --demo; else npx tsx src/database/seed.ts; fi
exec node dist/main.js
