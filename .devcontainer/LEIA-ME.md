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
Se o programa não responder: num terminal, `bash .devcontainer/start.sh` (registos em `/tmp/api.log` e `/tmp/web.log`). Depois de sincronizar alterações, recarregue a página.

## Ler faturas de fornecedores (foto ou PDF)

Compras → **Documentos de compra** → **Novo** → *Fatura de fornecedor* → **Ler fatura (foto ou PDF)**.
No iPhone/iPad pode tirar a fotografia ali mesmo; também aceita um PDF.

- **Sem configurar nada:** o programa lê o **código QR** da fatura (todas as faturas portuguesas o têm) e preenche
  o fornecedor (pelo NIF), o número da fatura, a data, e mostra os totais por taxa de IVA para conferir.
  As linhas são escolhidas à mão; o quadro *Lido da fatura* diz quanto falta por taxa até os totais baterem.
- **Com a chave da API Claude:** as linhas também são lidas e associadas aos artigos (código do fornecedor,
  código do artigo ou descrição). Confira sempre antes de carregar em **Registar**: nada é gravado sozinho.

Para ativar a leitura das linhas:
1. Crie uma chave em console.anthropic.com (é paga por utilização; uma fatura custa normalmente poucos cêntimos).
2. Em github.com → a sua fotografia → **Settings** → **Codespaces** → **Secrets** → **New secret**:
   nome `ANTHROPIC_API_KEY`, valor a chave, repositório **FFS-LG**.
3. Reinicie o codespace (menu ☰ → *Stop codespace* e volte a abri-lo).

Nunca escreva a chave em ficheiros do repositório. A imagem ou o PDF só são enviados para a Anthropic quando
a chave está configurada. Se o modelo principal recusar ler um documento, o pedido segue automaticamente
para um modelo alternativo (opção ativa por omissão).

