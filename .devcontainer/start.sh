#!/bin/bash
# Corre sempre que o ambiente arranca: liga a API (porta 3000) e a interface (porta 5173).
cd "$(dirname "$0")/.."
running() { (echo > /dev/tcp/localhost/$1) 2>/dev/null; }
running 3000 || nohup setsid pnpm dev:api > /tmp/api.log 2>&1 < /dev/null &
running 5173 || nohup setsid pnpm dev:web > /tmp/web.log 2>&1 < /dev/null &

# Safari (e o iPhone/iPad) bloqueia os cookies que as portas privadas do Codespaces exigem.
# Torna a porta 5173 acessível por endereço (difícil de adivinhar; o programa continua a pedir login).
if [ -n "$CODESPACE_NAME" ] && command -v gh > /dev/null; then
  nohup setsid bash -c '
    for i in $(seq 1 60); do (echo > /dev/tcp/localhost/5173) 2>/dev/null && break; sleep 2; done
    for i in 1 2 3 4 5; do gh codespace ports visibility 5173:public -c "$CODESPACE_NAME" && break; sleep 5; done
  ' > /tmp/ports.log 2>&1 < /dev/null &
  echo "Endereço do programa: https://${CODESPACE_NAME}-5173.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
fi
echo "A arrancar… se não abrir sozinho: separador PORTS → porta 5173 (FFS ERP). Registos: /tmp/api.log e /tmp/web.log"
