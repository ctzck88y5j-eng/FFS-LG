#!/bin/bash
# Corre sempre que o ambiente arranca: liga a API (porta 3000) e a interface (porta 5173).
cd "$(dirname "$0")/.."
running() { (echo > /dev/tcp/localhost/$1) 2>/dev/null; }
running 3000 || nohup setsid pnpm dev:api > /tmp/api.log 2>&1 < /dev/null &
running 5173 || nohup setsid pnpm dev:web > /tmp/web.log 2>&1 < /dev/null &
echo "A arrancar… abra o separador PORTS e a porta 5173 (FFS ERP). Registos: /tmp/api.log e /tmp/web.log"
