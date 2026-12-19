#!/bin/bash
# Corre sempre que o ambiente arranca. O programa fica todo num só endereço (porta 3000):
# a interface é compilada (funciona no Safari/iPhone) e servida pela API.
# As alterações ao código recompilam sozinhas; basta recarregar a página.
cd "$(dirname "$0")/.."
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
running() { (echo > /dev/tcp/127.0.0.1/$1) 2>/dev/null; }
if ! running 3000; then
  pnpm --filter @erp/web exec vite build > /tmp/web.log 2>&1 || echo "ERRO a compilar a interface: ver /tmp/web.log"
  nohup setsid pnpm --filter @erp/web exec vite build --watch >> /tmp/web.log 2>&1 < /dev/null &
  nohup setsid pnpm dev:api > /tmp/api.log 2>&1 < /dev/null &
fi

# Safari (e o iPhone/iPad) bloqueia os cookies que as portas privadas do Codespaces exigem:
# torna a porta 3000 acessível por endereço (difícil de adivinhar; o programa continua a pedir login).
if [ -n "$CODESPACE_NAME" ] && command -v gh > /dev/null; then
  nohup setsid bash -c '
    for i in $(seq 1 90); do (echo > /dev/tcp/127.0.0.1/3000) 2>/dev/null && break; sleep 2; done
    for i in 1 2 3 4 5; do gh codespace ports visibility 3000:public -c "$CODESPACE_NAME" && break; sleep 5; done
  ' > /tmp/ports.log 2>&1 < /dev/null &
  echo "Endereço do programa: https://${CODESPACE_NAME}-3000.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
fi
echo "A arrancar (1-2 min)… depois abra o separador PORTS → porta 3000 (FFS ERP). Registos: /tmp/api.log e /tmp/web.log"
