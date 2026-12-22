import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { fmtInt, Kpi, KpiGrid } from '../../components/charts';
import { Badge, CustomerPicker, type CustomerRef, DataTable, Field, Loading, Modal, PageHead, Tabs, useAction } from '../../components/ui';
import { post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { dmy, dmyhm, eur } from '../../lib/format';
import { n, pctTxt, useFin, usePeriod } from '../finance/common';

function useSalesSettings() {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data } = useFin('/commercial/settings');
  const save = (body: Record<string, unknown>) =>
    run(async () => {
      await put('/commercial/settings', body);
      qc.invalidateQueries();
    }, 'Configuração guardada');
  return { data, save, busy };
}

const A_STATUS: Record<string, [string, string]> = { P: ['Por decidir', 'orange'], A: ['Aprovado', 'green'], R: ['Recusado', 'red'] };

// ───────────── Aprovações: descontos e margens ─────────────

export function SalesApprovals({ kind }: { kind: 'DISCOUNT' | 'MARGIN' }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { data } = useFin('/commercial/approvals', { kind });
  const [tab, setTab] = useState<'pending' | 'history'>('pending');
  const decide = (a: any, decision: 'A' | 'R') => {
    const note = decision === 'R' ? window.prompt('Motivo da recusa (opcional)', '') : '';
    if (note === null) return;
    run(
      async () => {
        await post('/commercial/approvals/decide', {
          id: a.id ?? undefined,
          kind,
          customerId: a.customerId ?? undefined,
          documentId: a.documentId ?? undefined,
          productId: a.productId ?? undefined,
          requested: String(a.requested ?? 0),
          reference: String(a.reference ?? 0),
          decision,
          note: note || undefined,
        });
        qc.invalidateQueries({ queryKey: ['fin', '/commercial/approvals'] });
      },
      decision === 'A' ? 'Aprovado' : 'Recusado',
    );
  };
  const isDisc = kind === 'DISCOUNT';
  if (!data) return <Loading />;
  const limit = isDisc ? `máximo ${data.policies.maxDiscountPct}%` : `mínimo ${data.policies.minMarginPct}%`;
  const rows = tab === 'pending' ? data.pending : data.history;
  return (
    <>
      <PageHead
        title={isDisc ? '🎟️ Descontos excecionais' : '📉 Margens abaixo do mínimo'}
        sub={
          isDisc
            ? `Linhas de venda dos últimos 90 dias com desconto acima do ${limit} sem aprovação — e os pedidos dos vendedores`
            : `Linhas de venda dos últimos 90 dias com margem abaixo do ${limit} — confirme ou corrija o preço`
        }
      >
        <button className="btn" onClick={() => nav('/vendas/configuracoes/politicas')}>
          Alterar o {isDisc ? 'máximo' : 'mínimo'}
        </button>
      </PageHead>
      <KpiGrid>
        <Kpi label="Por decidir" value={data.pending.length} fmt={fmtInt} tone={data.pending.length ? 'warn' : undefined} />
        <Kpi label="Valor das linhas" value={data.pending.reduce((a: number, x: any) => a + (x.net ?? 0), 0)} />
        <Kpi label="Decididos" value={data.history.length} fmt={fmtInt} />
      </KpiGrid>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          ['pending', `Por decidir (${data.pending.length})`],
          ['history', 'Histórico'],
        ]}
      />
      <DataTable
        rows={rows}
        empty={tab === 'pending' ? 'Nada por decidir. 👍' : 'Sem decisões.'}
        onRow={(a: any) => a.documentId && nav(`/vendas/documentos/${a.documentId}`)}
        exportTitle={isDisc ? 'Descontos excecionais' : 'Margens abaixo do mínimo'}
        columns={[
          { h: 'Documento', r: (a: any) => <strong>{a.docNumber}</strong> },
          { h: 'Data', r: (a: any) => (a.date ? dmy(a.date) : a.createdAt ? dmy(a.createdAt) : '') },
          { h: 'Cliente', r: (a: any) => a.customer },
          { h: 'Vendedor', r: (a: any) => a.salesperson ?? a.requestedBy ?? '' },
          { h: 'Artigo', r: (a: any) => a.product },
          { h: 'Valor', r: (a: any) => (a.net != null ? eur(a.net) : ''), num: true },
          { h: isDisc ? 'Desconto' : 'Margem', r: (a: any) => <strong style={{ color: '#c62828' }}>{pctTxt(a.requested)}</strong>, num: true },
          { h: isDisc ? 'Máximo' : 'Mínimo', r: (a: any) => pctTxt(a.reference, 0), num: true },
          { h: 'Estado', r: (a: any) => <Badge color={A_STATUS[a.status][1]} label={A_STATUS[a.status][0]} /> },
          ...(tab === 'history'
            ? [
                { h: 'Decidido por', r: (a: any) => `${a.decidedBy}${a.decidedAt ? ` · ${dmyhm(a.decidedAt)}` : ''}` },
                { h: 'Nota', r: (a: any) => a.decisionNote ?? '' },
              ]
            : can('MANAGER')
              ? [
                  {
                    h: '',
                    r: (a: any) => (
                      <div className="row" style={{ gap: 4 }} onClick={(e) => e.stopPropagation()}>
                        <button className="btn small primary" disabled={busy} onClick={() => decide(a, 'A')}>
                          Aprovar
                        </button>
                        <button className="btn small danger" disabled={busy} onClick={() => decide(a, 'R')}>
                          Recusar
                        </button>
                      </div>
                    ),
                  },
                ]
              : []),
        ]}
      />
    </>
  );
}

// ───────────── Limites de crédito ─────────────

const CREDIT_STATE: Record<string, [string, string]> = {
  BLOCKED: ['Bloqueado', 'red'],
  OVER: ['Acima do limite', 'red'],
  NEAR: ['Perto do limite', 'orange'],
  OVERDUE: ['Dívida vencida', 'orange'],
};

export function CreditLimits() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { data } = useFin('/commercial/approvals', { kind: 'CREDIT' });
  const [req, setReq] = useState<{ c: CustomerRef | null; limit: string; reason: string } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['fin', '/commercial/approvals'] });
  if (!data) return <Loading />;
  const block = (c: any, blocked: boolean) =>
    run(
      async () => {
        await post(`/commercial/customers/${c.id}/credit-block`, { blocked });
        refresh();
      },
      blocked ? 'Cliente bloqueado' : 'Cliente desbloqueado',
    );
  const decide = (a: any, decision: 'A' | 'R') =>
    run(
      async () => {
        await post('/commercial/approvals/decide', { id: a.id, kind: 'CREDIT', decision });
        refresh();
      },
      decision === 'A' ? 'Novo limite aprovado' : 'Pedido recusado',
    );
  const mode = data.policies.creditControl;
  return (
    <>
      <PageHead
        title="🔐 Limites de crédito"
        sub={`Clientes bloqueados, acima ou perto do limite e com dívida vencida há mais de ${data.policies.overdueBlockDays} dias. Controlo: ${mode === 'BLOCK' ? 'impede faturas e encomendas' : mode === 'WARN' ? 'só avisa' : 'desligado'}.`}
      >
        <button className="btn primary" onClick={() => setReq({ c: null, limit: '', reason: '' })}>
          Pedir aumento de limite
        </button>
      </PageHead>
      <KpiGrid>
        <Kpi label="Bloqueados" value={data.customers.filter((c: any) => c.blocked).length} fmt={fmtInt} tone="bad" />
        <Kpi label="Acima do limite" value={data.customers.filter((c: any) => c.state === 'OVER').length} fmt={fmtInt} tone="warn" />
        <Kpi label="Dívida vencida destes clientes" value={data.customers.reduce((a: number, c: any) => a + c.overdue, 0)} invert />
        <Kpi label="Pedidos por decidir" value={data.pending.length} fmt={fmtInt} />
      </KpiGrid>
      {data.pending.length > 0 && (
        <>
          <h3>Pedidos de aumento de limite</h3>
          <DataTable
            rows={data.pending}
            columns={[
              { h: 'Cliente', r: (a: any) => <strong>{a.customer}</strong> },
              { h: 'Pedido por', r: (a: any) => a.requestedBy },
              { h: 'Limite atual', r: (a: any) => eur(a.reference), num: true },
              { h: 'Limite pedido', r: (a: any) => <strong>{eur(a.requested)}</strong>, num: true },
              { h: 'Motivo', r: (a: any) => a.reason },
              ...(can('MANAGER')
                ? [
                    {
                      h: '',
                      r: (a: any) => (
                        <div className="row" style={{ gap: 4 }}>
                          <button className="btn small primary" disabled={busy} onClick={() => decide(a, 'A')}>
                            Aprovar
                          </button>
                          <button className="btn small danger" disabled={busy} onClick={() => decide(a, 'R')}>
                            Recusar
                          </button>
                        </div>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        </>
      )}
      <h3>Clientes a vigiar</h3>
      <DataTable
        rows={data.customers}
        empty="Nenhum cliente perto ou acima do limite. 👍"
        onRow={(c: any) => nav(`/clientes/${c.id}`)}
        exportTitle="Limites de crédito"
        columns={[
          { h: 'Cliente', r: (c: any) => <strong>{c.name}</strong> },
          { h: 'Vendedor', r: (c: any) => c.salesperson },
          { h: 'Limite', r: (c: any) => (c.creditLimit ? eur(c.creditLimit) : 'sem limite'), num: true },
          { h: 'Em aberto', r: (c: any) => eur(c.open), num: true },
          { h: 'Uso', r: (c: any) => pctTxt(c.usePct, 0), num: true },
          { h: 'Vencido', r: (c: any) => (c.overdue ? `${eur(c.overdue)} (${c.overdueDays} d.)` : '—'), num: true },
          { h: 'Estado', r: (c: any) => <Badge color={CREDIT_STATE[c.state][1]} label={CREDIT_STATE[c.state][0]} /> },
          ...(can('MANAGER')
            ? [
                {
                  h: '',
                  r: (c: any) => (
                    <button
                      className={`btn small ${c.blocked ? '' : 'danger'}`}
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        block(c, !c.blocked);
                      }}
                    >
                      {c.blocked ? 'Desbloquear' : 'Bloquear'}
                    </button>
                  ),
                },
              ]
            : []),
        ]}
      />
      <h3>Histórico de decisões</h3>
      <DataTable
        rows={data.history}
        empty="Sem decisões."
        columns={[
          { h: 'Cliente', r: (a: any) => a.customer },
          { h: 'Limite pedido', r: (a: any) => eur(a.requested), num: true },
          { h: 'Estado', r: (a: any) => <Badge color={A_STATUS[a.status][1]} label={A_STATUS[a.status][0]} /> },
          { h: 'Decidido por', r: (a: any) => `${a.decidedBy}${a.decidedAt ? ` · ${dmyhm(a.decidedAt)}` : ''}` },
        ]}
      />
      {req && (
        <Modal
          title="Pedir aumento de limite de crédito"
          onClose={() => setReq(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy || !req.c || !n(req.limit)}
              onClick={() =>
                run(async () => {
                  const cur = data.customers.find((c: any) => c.id === req.c!.id)?.creditLimit ?? (req.c as any).creditLimit ?? 0;
                  await post('/commercial/approvals', {
                    kind: 'CREDIT',
                    customerId: req.c!.id,
                    requested: String(n(req.limit.replace(',', '.'))),
                    reference: String(n(cur)),
                    reason: req.reason,
                  });
                  refresh();
                  setReq(null);
                }, 'Pedido enviado para aprovação')
              }
            >
              Enviar pedido
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Cliente" className="span-2">
              <CustomerPicker value={req.c} onChange={(c) => setReq({ ...req, c })} />
            </Field>
            <Field label="Novo limite €">
              <input inputMode="decimal" value={req.limit} onChange={(e) => setReq({ ...req, limit: e.target.value })} />
            </Field>
            <Field label="Motivo" className="span-2">
              <textarea value={req.reason} onChange={(e) => setReq({ ...req, reason: e.target.value })} />
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}

// ───────────── Auditoria ─────────────

const ACTIONS: Record<string, string> = {
  CREATE: 'Criação',
  UPDATE: 'Alteração',
  DELETE: 'Eliminação',
  ISSUE: 'Emissão',
  CANCEL: 'Anulação',
  APPROVE: 'Aprovação',
  REJECT: 'Recusa',
  DELIVERY: 'Entrega',
  PAYMENT: 'Pagamento',
};
const ENTITY: Record<string, string> = {
  document: 'Documento',
  receipt: 'Recibo',
  customer: 'Cliente',
  customer_group: 'Grupo de clientes',
  price_list: 'Tabela de preços',
  sales_promotion: 'Campanha',
  customer_contract: 'Contrato',
  sales_issue: 'Devolução / reclamação',
  opportunity: 'Oportunidade',
  territory: 'Território',
  sales_settings: 'Configuração',
  sales_approval: 'Aprovação',
  lead: 'Prospeto',
  visit: 'Visita',
  proposal: 'Proposta',
  target: 'Objetivo',
  commission: 'Comissão',
};
const ACTION_COLOR: Record<string, string> = { CANCEL: 'red', DELETE: 'red', REJECT: 'red', APPROVE: 'green', DELIVERY: 'green', ISSUE: 'blue', CREATE: 'blue' };

export function SalesAudit() {
  const nav = useNavigate();
  const p = usePeriod(new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10));
  const [q, setQ] = useState('');
  const [action, setAction] = useState('');
  const { data } = useFin<any[]>('/commercial/audit', { from: p.from, to: p.to, q: q || undefined, action: action || undefined });
  return (
    <>
      <PageHead title="🕵️ Auditoria comercial" sub="Quem emitiu, alterou, anulou ou aprovou documentos, preços, condições, clientes e configurações de vendas" />
      {p.bar}
      <div className="card row" style={{ marginBottom: 12, gap: 12, flexWrap: 'wrap' }}>
        <Field label="Pesquisar">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="documento, cliente ou utilizador" />
        </Field>
        <Field label="Ação">
          <select value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="">Todas</option>
            {Object.entries(ACTIONS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {data && (
        <KpiGrid>
          <Kpi label="Registos" value={data.length} fmt={fmtInt} />
          <Kpi
            label="Anulações e eliminações"
            value={data.filter((r) => ['CANCEL', 'DELETE'].includes(r.action)).length}
            fmt={fmtInt}
            tone={data.some((r) => r.action === 'CANCEL') ? 'warn' : undefined}
          />
          <Kpi
            label="Alterações de preços e condições"
            value={data.filter((r) => ['price_list', 'sales_promotion', 'customer_contract', 'customer_group'].includes(r.entity)).length}
            fmt={fmtInt}
          />
          <Kpi label="Utilizadores" value={new Set(data.map((r) => r.userName)).size} fmt={fmtInt} />
        </KpiGrid>
      )}
      <DataTable
        rows={data}
        empty="Sem registos no período."
        onRow={(r: any) => (r.entity === 'document' ? nav(`/vendas/documentos/${r.entityId}`) : r.entity === 'customer' ? nav(`/clientes/${r.entityId}`) : undefined)}
        exportTitle="Auditoria comercial"
        columns={[
          { h: 'Quando', r: (r: any) => dmyhm(r.createdAt) },
          { h: 'Utilizador', r: (r: any) => r.userName ?? '—' },
          { h: 'Ação', r: (r: any) => <Badge color={ACTION_COLOR[r.action] ?? ''} label={ACTIONS[r.action] ?? r.action} /> },
          { h: 'Objeto', r: (r: any) => ENTITY[r.entity] ?? r.entity },
          { h: 'Referência', r: (r: any) => r.ref ?? '—' },
          { h: 'Cliente', r: (r: any) => r.customer ?? '—' },
          {
            h: 'Detalhe',
            r: (r: any) => (
              <span className="small muted">
                {[
                  r.data?.grossTotal != null ? eur(r.data.grossTotal) : '',
                  r.data?.price != null ? `preço ${eur(r.data.price)}` : '',
                  r.data?.reason,
                  r.data?.status,
                  r.data?.prepStatus,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            ),
          },
        ]}
      />
    </>
  );
}

// ───────────── Configurações ─────────────

const POLICIES: Array<{ k: string; label: string; hint: string; type: 'num' | 'credit' }> = [
  { k: 'maxDiscountPct', label: 'Desconto máximo sem aprovação (%)', hint: 'Acima disto o desconto é excecional e vai a aprovação', type: 'num' },
  { k: 'minMarginPct', label: 'Margem mínima por linha (%)', hint: 'Vendas abaixo desta margem vão a aprovação', type: 'num' },
  { k: 'creditControl', label: 'Controlo de crédito', hint: 'O que fazer quando o cliente passa o limite ou tem dívida vencida antiga', type: 'credit' },
  { k: 'creditAlertPct', label: 'Alerta de crédito a partir de (% do limite)', hint: 'O cliente entra em «perto do limite»', type: 'num' },
  { k: 'overdueBlockDays', label: 'Bloquear com dívida vencida há mais de (dias)', hint: '0 = não bloqueia por atraso', type: 'num' },
  { k: 'quoteValidityDays', label: 'Validade das propostas e orçamentos (dias)', hint: 'Propostas mais antigas aparecem como expiradas', type: 'num' },
  { k: 'inactiveDays', label: 'Cliente inativo após (dias sem compras)', hint: 'Usado na segmentação, nos alertas e nos clientes em risco', type: 'num' },
  { k: 'contractNoticeDays', label: 'Aviso de fim de contrato (dias)', hint: 'Contratos a terminar entram nos alertas', type: 'num' },
  { k: 'lateOrderDays', label: 'Encomenda atrasada após (dias)', hint: 'Encomendas pendentes há mais tempo são alerta', type: 'num' },
];

export function SalesPolicies() {
  const { can } = useAuth();
  const { data: s, save, busy } = useSalesSettings();
  const [p, setP] = useState<Record<string, any> | null>(null);
  useEffect(() => s && setP(s.policies), [s]);
  if (!s || !p) return <Loading />;
  return (
    <>
      <PageHead title="📐 Políticas comerciais" sub="Regras de descontos, margens, crédito e prazos aplicadas a todas as vendas da empresa">
        {can('MANAGER') && (
          <>
            <button className="btn" onClick={() => setP(s.defaults.policies)}>
              Repor predefinições
            </button>
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                save({
                  policies: Object.fromEntries(
                    POLICIES.map(({ k, type }) => [
                      k,
                      type === 'credit' ? p[k] : ['maxDiscountPct', 'minMarginPct'].includes(k) ? String(n(String(p[k]).replace(',', '.'))) : n(p[k]),
                    ]),
                  ),
                })
              }
            >
              Guardar
            </button>
          </>
        )}
      </PageHead>
      <div className="card">
        {POLICIES.map(({ k, label, hint, type }) => (
          <div key={k} className="row" style={{ gap: 12, padding: '10px 0', borderBottom: '1px solid var(--line)', alignItems: 'center' }}>
            <div style={{ flex: 1 }}>
              <strong>{label}</strong>
              <div className="muted small">{hint}</div>
            </div>
            {type === 'credit' ? (
              <select value={p[k]} disabled={!can('MANAGER')} onChange={(e) => setP({ ...p, [k]: e.target.value })}>
                <option value="NONE">Sem controlo</option>
                <option value="WARN">Avisar</option>
                <option value="BLOCK">Impedir faturas e encomendas</option>
              </select>
            ) : (
              <input inputMode="decimal" style={{ width: 110 }} value={p[k] ?? ''} disabled={!can('MANAGER')} onChange={(e) => setP({ ...p, [k]: e.target.value })} />
            )}
          </div>
        ))}
      </div>
    </>
  );
}

const AUTOMATIONS: Array<[string, string, string]> = [
  ['applyPriceRules', 'Aplicar as regras de preço nos documentos', 'Preço do cliente, campanha, tabela de preços e desconto de grupo/contrato propostos automaticamente'],
  ['flagExceptionalDiscounts', 'Enviar descontos excecionais para aprovação', 'Linhas com desconto acima do máximo aparecem em «Descontos excecionais»'],
  ['flagLowMargins', 'Enviar margens baixas para aprovação', 'Linhas com margem abaixo do mínimo aparecem em «Margens abaixo do mínimo»'],
  [
    'autoBlockOverdue',
    'Bloquear clientes com dívida vencida antiga',
    'Com o controlo de crédito em «Impedir», não deixa faturar a quem tem dívida vencida há mais dos dias definidos',
  ],
  ['claimOnFailedDelivery', 'Abrir reclamação quando uma entrega falha', 'Regista a ocorrência para acompanhamento'],
  ['riskAlerts', 'Alertar clientes em risco', 'Clientes que deixam de comprar no ritmo habitual entram nos alertas'],
  ['rappelAccrual', 'Calcular o rappel em cada fecho de mês', 'O rappel acumulado aparece nos alertas e no rappel de clientes'],
];

export function SalesAutomations() {
  const { can } = useAuth();
  const { data: s, save, busy } = useSalesSettings();
  const [a, setA] = useState<Record<string, boolean> | null>(null);
  useEffect(() => s && setA(s.automations), [s]);
  if (!s || !a) return <Loading />;
  return (
    <>
      <PageHead title="⚙️ Automatismos" sub="Tarefas que o programa faz sozinho nas vendas">
        {can('MANAGER') && (
          <button className="btn primary" disabled={busy} onClick={() => save({ automations: a })}>
            Guardar
          </button>
        )}
      </PageHead>
      <div className="card">
        {AUTOMATIONS.map(([k, label, hint]) => (
          <label key={k} className="row" style={{ gap: 12, padding: '10px 0', borderBottom: '1px solid var(--line)', alignItems: 'center', cursor: 'pointer' }}>
            <input type="checkbox" checked={!!a[k]} disabled={!can('MANAGER')} onChange={(e) => setA({ ...a, [k]: e.target.checked })} />
            <div style={{ flex: 1 }}>
              <strong>{label}</strong>
              <div className="muted small">{hint}</div>
            </div>
          </label>
        ))}
      </div>
    </>
  );
}

const COPY_OPTIONS = ['Original', 'Original + Duplicado', 'Original + Duplicado + Triplicado', 'Original + Duplicado + Triplicado + Quadruplicado'];

export function SalesDocTypes() {
  const nav = useNavigate();
  const { can } = useAuth();
  const { data: s, save, busy } = useSalesSettings();
  const [t, setT] = useState<Record<string, { enabled?: boolean; copies?: number }> | null>(null);
  useEffect(() => s && setT(s.types), [s]);
  if (!s || !t) return <Loading />;
  return (
    <>
      <PageHead
        title="🗂️ Tipos de documentos"
        sub="Documentos de venda disponíveis e as cópias impressas de cada um. As séries e o ATCUD configuram-se em Financeiro › Fiscalidade › Séries documentais e ATCUD."
      >
        <button className="btn" onClick={() => nav('/financeiro/fiscal/series/gestao')}>
          Séries e ATCUD
        </button>
        {can('MANAGER') && (
          <button className="btn primary" disabled={busy} onClick={() => save({ types: t })}>
            Guardar
          </button>
        )}
      </PageHead>
      <DataTable
        rows={s.docTypes}
        noExport
        columns={[
          { h: 'Código', r: (d: any) => <strong>{d.code}</strong> },
          { h: 'Documento', r: (d: any) => d.name },
          { h: 'Grupo', r: (d: any) => d.group },
          { h: 'Para que serve', r: (d: any) => <span className="small">{d.description}</span> },
          {
            h: 'Cópias impressas',
            r: (d: any) => (
              <select
                value={t[d.code]?.copies ?? s.defaultCopies?.[d.code] ?? 1}
                disabled={!can('MANAGER')}
                onChange={(e) => setT({ ...t, [d.code]: { ...t[d.code], copies: Number(e.target.value) } })}
              >
                {COPY_OPTIONS.map((o, i) => (
                  <option key={o} value={i + 1}>
                    {o}
                  </option>
                ))}
              </select>
            ),
          },
          {
            h: 'Disponível',
            r: (d: any) =>
              d.code === 'RC' ? (
                '—'
              ) : (
                <input
                  type="checkbox"
                  checked={t[d.code]?.enabled ?? true}
                  disabled={!can('MANAGER')}
                  onChange={(e) => setT({ ...t, [d.code]: { ...t[d.code], enabled: e.target.checked } })}
                />
              ),
          },
        ]}
      />
      <p className="muted small mt">
        Ao imprimir saem todas as cópias definidas, cada uma identificada (Original, Duplicado, Triplicado). A primeira impressão é a original; qualquer reimpressão de um documento
        certificado sai com a menção <strong>«2.ª via»</strong> e fica registada na auditoria. As guias acompanham a mercadoria em duplicado e o triplicado fica no emitente.
      </p>
    </>
  );
}
