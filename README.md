# FFS ERP

Programa de faturação português (preparado para certificação AT) que evolui para um ERP modular:
vendas, stocks, CRM, compras, logística, tesouraria e recursos humanos; a seguir, contabilidade.

## O que já existe

| Módulo | Funcionalidades |
|---|---|
| **Base** | Multiempresa, utilizadores com perfis (administrador, gestor, utilizador), registo de atividade |
| **Faturação** | Fatura (FT), fatura simplificada (FS), fatura-recibo (FR), nota de crédito (NC), nota de débito (ND), orçamento (OR), nota de encomenda (NE), recibo (RC) |
| | Séries com código de validação AT e **ATCUD**, numeração sequencial, **assinatura RSA-SHA1 encadeada**, **código QR** (Portaria 195/2020), PDF A4 (original/duplicado), anulação com motivo, conversão orçamento → encomenda → fatura, notas de crédito com controlo do valor disponível |
| | **SAF-T (PT) 1.04_01** — faturação, documentos de conferência e recibos, em Windows-1252 |
| | Conta corrente do cliente, recibos com utilização de créditos, antiguidade de saldos, mapa de IVA |
| **Clientes e artigos** | Validação de NIF, consumidor final, regras AT (NIF imutável com documentos), preços especiais por cliente, desconto habitual, prazos de pagamento, taxas de IVA do continente/Açores/Madeira, motivos de isenção M01–M99, marcas/parceiros, vendedores |
| **Stocks** | Armazéns, saldos, entradas/saídas/inventário, transferências, **custo médio ponderado**, saída automática nas vendas, devolução nas notas de crédito, estorno nas anulações, bloqueio de stock negativo (configurável), análise de cobertura (rutura, falta próxima, abaixo do mínimo, excesso, parado) |
| **CRM** | Ficha comercial (tipo de espaço, dia e ordem de visita, dono/compradores com aniversários), agenda de visitas por dia, registo de visitas com motivo de não encomenda, prospetos com pipeline e conversão em cliente, pendentes |
| **Análise** | Painel (vendas do mês/ano vs. ano anterior, em aberto, valor do stock, alertas), vendas por vendedor/marca/cliente/artigo/família/tipo/localidade |
| **Importação** | CSV de clientes e de artigos/stock (formatos exportados por outros programas de faturação) |
| **Compras** | Fornecedores (NIF, IBAN, prazos, marca), encomenda (ECF), guia de receção (VGR) com receção parcial, fatura de fornecedor (VFT, com referência do fornecedor e controlo de duplicados), nota de crédito (VNC); entrada em stock com **custo médio**; conta corrente e pagamentos; sugestão de encomenda a partir da análise de stock; **ler a fatura do fornecedor** por fotografia ou PDF (código QR da AT: fornecedor, número, data e totais por taxa de IVA; com chave da API Claude, também as linhas, associadas aos artigos pelo código do fornecedor, código ou descrição) |
| **Logística** | **Reserva de stock** ao gravar a nota de encomenda (o stock reservado fica bloqueado para outras vendas e saídas; atribuição do stock em falta às encomendas mais antigas), **picking** por quantidade total das encomendas (por artigo, distribuído depois pelas encomendas mais antigas) ou encomenda a encomenda, com impressão, quantidades separadas e **faturação no fim do picking** (a encomenda passa a fatura com as quantidades separadas e as faturas imprimem-se num só PDF); o que não foi separado fica **Em espera** na encomenda, volta a ser reservado quando entra stock e regressa ao picking (ou dá-se a encomenda por concluída); Guias de transporte (GT), remessa (GR), movimentação de ativos/transferência entre armazéns (GA) e devolução ao fornecedor (GD): assinadas, com ATCUD e QR, locais de carga/descarga, hora de início, matrícula, registo do **código AT**; faturação a partir da guia sem duplicar o stock; quadro de entregas (por expedir → em trânsito → entregue/falhou); SAF-T *MovementOfGoods* |
| **Tesouraria** | Contas de caixa e bancos, movimentos automáticos (faturas-recibo, recibos, pagamentos a fornecedores, salários), movimentos manuais e transferências, importação de extratos CSV com **conciliação automática** e manual, previsão por semanas (recebimentos, pagamentos, salários) |
| **Recursos humanos** | Colaboradores (contrato, horário, IBAN, NISS, dependentes), férias e faltas com feriados nacionais, parâmetros (subsídio de refeição dinheiro/cartão, meses dos subsídios), tabelas de retenção de IRS importadas em CSV, processamento mensal (subsídios por inteiro ou em duodécimos, SS 11 % / 23,75 %, IRS), recibos em PDF, ficheiro de transferências, resumo para DMR/SS e pagamento com movimento de tesouraria |
| **Ferramentas** | **Empresa de testes** (cópia completa da empresa para treinar, documentos marcados "FORMAÇÃO" sem QR nem SAF-T, recriar/apagar a qualquer momento), **simulador salarial** (alterar vencimento, subsídios, dependentes, faltas, abonos/descontos, calcular o bruto para um líquido pretendido, projeção anual), **pré-visualização** de faturas, recibos, compras, pagamentos e guias com os efeitos em stock, custos, conta corrente e tesouraria antes de gravar, **verificação e correções**: deteta stock negativo, recibos/pagamentos duplicados, guias por faturar ou sem código AT, entregas paradas, créditos por usar, vencidos, movimentos por conciliar e colaboradores sem IBAN; assistentes que simulam e aplicam a correção (fatura, recibo, duplicado, stock, guia, estado de entrega, faturar guias) |

A interface usa um verde seco (#5f6f2a) com contraste AA e cores de gráfico testadas para daltonismo.

Parte do modelo comercial (ficha de cliente, agenda, prospetos, estados do stock, marcas por prefixo de código) foi herdada do dashboard *To Mate*.

## Experimentar sem instalar (GitHub Codespaces)

[![Abrir no GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/ctzck88y5j-eng/FFS-LG?ref=claude/charming-wright-bsi07c)

Ambiente privado no browser, com o programa, a base de dados e os dados de demonstração já instalados
(`demo@ffs.pt` / `demo1234`). Ver `.devcontainer/LEIA-ME.md`.

## Arranque rápido

Requisitos: Node.js 22+, pnpm 10+, PostgreSQL 16 (ou `docker compose up -d`).

```bash
pnpm install
cp apps/api/.env.example apps/api/.env      # ajuste DATABASE_URL e JWT_SECRET
pnpm db:migrate
pnpm db:seed               # tabelas de referência (motivos de isenção)
pnpm --filter @erp/api db:seed -- --demo    # opcional: empresa de demonstração (demo@ffs.pt / demo1234)
pnpm dev:api               # http://localhost:3000/api
pnpm dev:web               # http://localhost:5173
```

Sem dados de demonstração, o primeiro acesso pede para criar o administrador e a empresa.

Testes: `pnpm --filter @erp/api test` (núcleo fiscal: NIF, totais, hash, ATCUD, QR).

## Pôr na internet (Render)

[![Instalar no Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/ctzck88y5j-eng/FFS-LG)

O repositório traz um `Dockerfile` (API e interface web no mesmo endereço) e um `render.yaml`.

**Como aplicação no iPad/iPhone:** abra o endereço no Safari → botão **Partilhar** → **Adicionar ao ecrã principal**.
Fica com o ícone FFS ERP e abre em ecrã inteiro, como uma aplicação.

1. Crie conta em [render.com](https://render.com) e ligue o GitHub.
2. **New → Blueprint** → escolha este repositório e o ramo → **Apply**. É criada a base de dados e o serviço web.
3. Ao fim de alguns minutos o endereço `https://ffs-erp-….onrender.com` fica disponível.
   Com `DEMO_DATA=true` entra com `demo@ffs.pt` / `demo1234` — **mude a palavra-passe ou ponha `DEMO_DATA=false`**,
   porque o endereço é público.

Plano gratuito: o serviço adormece após 15 min sem uso (o primeiro acesso demora ~1 min) e a base de dados
gratuita expira ao fim de 30 dias — para uso real escolha planos pagos. Sem disco persistente, defina a chave de
assinatura na variável `SIGNING_KEY` (PEM, com `\n` nas quebras de linha); senão é gerada uma nova a cada arranque.
A mesma imagem Docker funciona noutros serviços (Railway, Fly.io, um servidor próprio): basta `DATABASE_URL` e `JWT_SECRET`.

## Documentação

- [docs/ARQUITETURA.md](docs/ARQUITETURA.md) — estrutura, convenções e como acrescentar um módulo
- [docs/ROADMAP.md](docs/ROADMAP.md) — plano dos próximos módulos
- [docs/CERTIFICACAO-AT.md](docs/CERTIFICACAO-AT.md) — requisitos fiscais implementados e o que falta para a certificação
