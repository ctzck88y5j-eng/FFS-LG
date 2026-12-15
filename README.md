# FFS ERP

Programa de faturação português (preparado para certificação AT) que evolui para um ERP modular:
vendas, stocks, CRM e, a seguir, compras, logística, tesouraria, contabilidade e recursos humanos.

## O que já existe (fase 1)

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

Parte do modelo comercial (ficha de cliente, agenda, prospetos, estados do stock, marcas por prefixo de código) foi herdada do dashboard *To Mate*.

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

## Documentação

- [docs/ARQUITETURA.md](docs/ARQUITETURA.md) — estrutura, convenções e como acrescentar um módulo
- [docs/ROADMAP.md](docs/ROADMAP.md) — plano dos próximos módulos
- [docs/CERTIFICACAO-AT.md](docs/CERTIFICACAO-AT.md) — requisitos fiscais implementados e o que falta para a certificação
