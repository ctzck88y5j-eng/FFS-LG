#!/bin/bash
# Traz a versão mais recente do programa para o codespace e reinicia-o.
# Uso (terminal do codespace):  bash .devcontainer/atualizar.sh
BRANCH=claude/charming-wright-bsi07c
cd "${CODESPACE_VSCODE_FOLDER:-/workspaces/FFS-LG}" 2>/dev/null || cd "$(dirname "$0")/.."
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
echo "1/4 A guardar alterações locais (se houver)…"
git stash push -u -m "antes de atualizar $(date +%F_%T)" > /dev/null 2>&1 && echo "   (alterações locais guardadas: git stash list)"
echo "2/4 A buscar a versão nova…"
git fetch origin "$BRANCH" || { echo "ERRO: não consegui contactar o GitHub."; exit 1; }
git checkout -B "$BRANCH" FETCH_HEAD > /dev/null 2>&1 || { echo "ERRO ao mudar de versão:"; git status; exit 1; }
git branch --set-upstream-to="origin/$BRANCH" > /dev/null 2>&1
echo "3/4 A instalar componentes…"
pnpm install --frozen-lockfile > /tmp/install.log 2>&1 || pnpm install > /tmp/install.log 2>&1 || { echo "ERRO na instalação: ver /tmp/install.log"; tail -20 /tmp/install.log; exit 1; }
pnpm --filter @erp/api db:migrate > /tmp/migrate.log 2>&1 || echo "   aviso: migração da base de dados falhou (ver /tmp/migrate.log)"
echo "4/4 A reiniciar o programa…"
pkill -f "vite build" ; pkill -f "nest start" ; pkill -f "dist/main" ; sleep 3
if ! pnpm --filter @erp/web exec vite build > /tmp/web.log 2>&1; then
  echo "ERRO a compilar a interface:"; tail -20 /tmp/web.log; exit 1
fi
bash .devcontainer/start.sh > /dev/null
echo
echo "Feito. Versão: $(git log -1 --format='%h %s')"
echo "Espere 1 minuto e recarregue a página do programa (se continuar igual, feche o separador e abra de novo)."
