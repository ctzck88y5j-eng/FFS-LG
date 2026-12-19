# Arquitetura

Monorepo pnpm com duas aplicações:

```
apps/
  api/   NestJS 11 + Drizzle ORM + PostgreSQL     (regras de negócio, fiscalidade, PDF, SAF-T)
  web/   React 19 + Vite + TanStack Query           (interface)
```

## API

```
src/
  config.ts                 variáveis de ambiente
  database/
    schema.ts               esquema de TODAS as tabelas, agrupado por módulo
    migrate.ts, seed.ts     migrações (pasta drizzle/) e dados de referência
  common/                   autenticação (guarda global), auditoria, utilitários
  core/                     auth, empresas e utilizadores, configuração inicial de empresa
  modules/
    master-data/            impostos, clientes, artigos, vendedores, marcas, importação CSV
    inventory/              armazéns, movimentos e saldos de stock (serviço global)
    sales/                  séries, documentos, recibos, PDF, SAF-T, relatórios
      fiscal/               funções puras e testadas: NIF, totais, assinatura, ATCUD, QR
    crm/                    prospetos, visitas, pendentes, agenda
    sales/picking.ts        reservas das notas de encomenda, listas de picking (TOTAL/ORDER), faturação no fim do picking
    purchases/              fornecedores, documentos de compra (ECF/VGR/VFT/VNC), pagamentos, sugestão, leitura de faturas (QR da AT + API Claude)
    treasury/               contas, movimentos, extratos e conciliação, previsão (serviço global)
    hr/                     colaboradores, ausências, IRS, processamento salarial
      payroll-calc.ts       cálculo puro e testado: feriados, dias úteis, subsídios, SS, IRS
```

### Convenções

- **Multiempresa**: todas as tabelas de negócio têm `company_id`. A empresa ativa vem do cabeçalho
  `X-Company-Id`; a guarda global (`common/auth.guard.ts`) verifica o acesso e injeta `@Company()`.
- **Permissões**: `@Roles('MANAGER')` / `@Roles('ADMIN')` nos endpoints. `@Public()` e `@NoCompany()` para exceções.
- **Valores monetários**: `numeric` na base de dados, `decimal.js` no código — nunca `number` em cálculos fiscais.
- **Transações**: operações que mexem em vários registos (emissão, anulação, stock) correm em `db.transaction`
  e recebem `tx` (tipo `Tx`) para compor serviços (ex.: `InventoryService.applyMovement(tx, …)`).
- **Imutabilidade fiscal**: documentos emitidos nunca são alterados nem apagados; só mudam o estado
  (`A` anulado, `F` faturado) e o valor em aberto. A série é bloqueada (`SELECT … FOR UPDATE`) na emissão.
- **Auditoria**: `AuditService.log()` em todas as operações relevantes.
- **Tesouraria**: quem mexe em dinheiro chama `TreasuryService.record(tx, …)` dentro da mesma transação e
  `reverse(tx, …)` na anulação (apaga o movimento se não estiver conciliado; senão lança um estorno).
- **Guias de transporte** vivem na tabela `documents` (categoria `movement`), partilhando séries, assinatura,
  ATCUD, QR e SAF-T com as vendas. Uma fatura criada a partir de uma guia não movimenta stock.
- **Subconsultas correlacionadas** em Drizzle: escrever a coluna exterior por extenso (`"products"."id"`);
  `${tabela.id}` é gerado sem qualificação e liga-se à tabela interior.

- **Composição de transações**: `withTx(db, outer, fn)` (em `database.module.ts`) usa a transação exterior se
  existir; os serviços de emissão/anulação (`DocumentsService`, `ReceiptsService`, `PurchasesService`,
  `InventoryService.manualMovement`) aceitam um último parâmetro opcional `outer?: Tx`.
- **Simulação** (`modules/simulation`): `SimulationService.run(companyId, fn, commit)` corre `fn` numa transação,
  lê os efeitos (linhas alteradas nesta transação via `xmin = txid_current()`, criadas via `created_at = now()`,
  estado anterior lido noutra ligação) e desfaz tudo lançando um erro de rollback — ou confirma se `commit`.
  É a base da pré-visualização (`POST …/preview`) e dos assistentes de correção.
- **Correções** (`modules/corrections`): `checks()` devolve problemas por código; cada assistente
  (fatura, recibo, duplicado, stock, guia, entrega, faturar guias) só usa operações fiscais normais —
  anulação, nota de crédito, novo documento — nunca altera documentos emitidos.
- **Empresa de testes** (`core/sandbox.ts`): `companies.is_sandbox`/`sandbox_of_id`. A cópia percorre todas as
  tabelas com `company_id` (e as tabelas-filho listadas) por ordem topológica das chaves estrangeiras, com uma
  tabela temporária `_idmap` que troca todos os UUID. Apaga-se pela ordem inversa. PDFs levam a marca
  "FORMAÇÃO" e não têm QR; o SAF-T é recusado. Tabelas novas com `company_id` são copiadas automaticamente;
  tabelas-filho sem `company_id` têm de entrar em `CHILD_TABLES`.

### Acrescentar um módulo (ex.: Contabilidade)

1. Tabelas em `database/schema.ts` numa secção nova; `pnpm --filter @erp/api db:generate` cria a migração.
2. Pasta `src/modules/<modulo>/` com serviço(s), controlador(es) e `<modulo>.module.ts`.
3. Registar o módulo em `app.module.ts`.
4. Reutilizar serviços existentes: `InventoryService`, `TreasuryService`, `AuditService`.
5. Na web: página em `src/pages/`, rota em `App.tsx` e item no menu (`components/Layout.tsx`, retirar "brevemente").

## Web

- `lib/api.ts` — cliente HTTP (token JWT + empresa ativa), abertura de PDFs/downloads autenticados
- `lib/auth.tsx` — sessão, empresas, perfis (`can('MANAGER')`)
- `components/ui.tsx` — componentes base (tabelas, modais, formulários, pesquisa de clientes/artigos, avisos)
- `pages/` — uma página por área funcional
- Paleta de cores herdada do dashboard *To Mate* (`styles.css`)

## Produção (notas)

- Definir `JWT_SECRET` forte, `FISCAL_STRICT=true`, `CORS_ORIGIN`, e montar a chave privada de assinatura em `SIGNING_KEY_PATH`.
- Servir `apps/web/dist` por um proxy (nginx/Caddy) que encaminhe `/api` para a API.
- Cópias de segurança diárias da base de dados (obrigação legal de conservação: 10 anos).
