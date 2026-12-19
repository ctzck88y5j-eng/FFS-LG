# FFS ERP — ambiente de simulação

Este ambiente é privado (só a sua conta GitHub o vê) e serve para experimentar e melhorar o programa.

1. Espere que a instalação termine (a primeira vez demora 3–5 minutos).
2. O programa abre num separador do browser. Se não abrir: separador **PORTS** → porta **3000** → ícone do globo.
3. Entre com **demo@ffs.pt** / **demo1234**.
4. Menu **Ferramentas**: Verificação e correções, Simulador salarial, Empresa de testes.

**Safari / iPhone / iPad:** a porta 3000 é tornada pública automaticamente, porque o Safari bloqueia os cookies
das portas privadas. O endereço é difícil de adivinhar e o programa pede login, mas não o partilhe e mude a
palavra-passe de demonstração (ou volte a pôr a porta em *Private* no separador PORTS se usar Chrome/Edge).

**Editor em português:** o pacote de idioma é instalado automaticamente. Se o editor continuar em inglês:
tecla F1 (ou ⌘⇧P) → escreva **Configure Display Language** → escolha **pt-br** → **Restart**.

Os dados ficam guardados enquanto o ambiente existir. Para recomeçar do zero, apague o codespace e crie outro.
Se o programa não responder: num terminal, `bash .devcontainer/start.sh` (registos em `/tmp/api.log` e `/tmp/web.log`). Depois de sincronizar alterações, recarregue a página..
