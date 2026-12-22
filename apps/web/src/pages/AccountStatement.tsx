import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { get, qs } from '../lib/api';
import { DOC_NAMES, dmy, eur, today } from '../lib/format';
import { CustomerPicker, DataTable, Field, PageHead, SupplierPicker } from '../components/ui';
import { PRESETS, presetRange } from '../components/analytics';
import { useDebounced } from '../components/charts';
import { CustomerCredits } from '../components/CustomerCredits';

type Kind = 'customer' | 'supplier';

const CFG = {
  customer: {
    title: 'Conta corrente de clientes',
    sub: 'Faturas, notas de crédito e recibos por cliente, com saldo inicial, movimentos e saldo final',
    who: 'Cliente',
    balances: '/documents/balances',
    statement: (id: string) => `/documents/statement/${id}`,
    docLink: (m: any) => (['RC', 'CR', 'CS', 'DV'].includes(m.type) ? null : `/vendas/documentos/${m.id}`),
    profile: (id: string) => `/clientes/${id}`,
    debit: 'Débito',
    credit: 'Crédito',
    balanceHint: 'Saldo a receber (positivo = o cliente deve)',
    typeName: (t: string) =>
      (({ RC: 'Recibo', CR: 'Crédito do cliente', CS: 'Compensação de crédito', DV: 'Devolução ao cliente' }) as Record<string, string>)[t] ?? DOC_NAMES[t] ?? t,
  },
  supplier: {
    title: 'Conta corrente de fornecedores',
    sub: 'Faturas, notas de crédito e pagamentos por fornecedor, com saldo inicial, movimentos e saldo final',
    who: 'Fornecedor',
    balances: '/purchases/balances',
    statement: (id: string) => `/purchases/statement/${id}`,
    docLink: (m: any) => (m.type === 'PAG' ? null : `/compras/documentos/${m.id}`),
    profile: (id: string) => `/compras/fornecedores/${id}`,
    debit: 'Débito',
    credit: 'Crédito',
    balanceHint: 'Saldo a pagar (positivo = devemos ao fornecedor)',
    typeName: (t: string) => ({ VFT: 'Fatura de fornecedor', VNC: 'Nota de crédito de fornecedor', PAG: 'Pagamento' })[t] ?? t,
  },
};

/** Conta corrente: lista de saldos de todos os clientes/fornecedores e extrato de cada um */
export function AccountStatement({ kind }: { kind: Kind }) {
  const cfg = CFG[kind];
  const [sp, setSp] = useSearchParams();
  const preset = sp.get('p') ?? 'ano';
  const [pf, pt] = presetRange(preset);
  const from = preset === 'custom' ? (sp.get('from') ?? pf) : pf;
  const to = preset === 'custom' ? (sp.get('to') ?? pt) : pt;
  const id = sp.get('id') ?? '';
  const name = sp.get('n') ?? '';
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
    setSp(next, { replace: true });
  };
  const pick = (e: any) => update({ id: e?.id ?? null, n: e?.name ?? null });

  return (
    <>
      <PageHead title={id ? `${cfg.title.split(' de ')[0]} — ${name}` : cfg.title} sub={cfg.sub}>
        {id && (
          <>
            <button className="btn" onClick={() => pick(null)}>
              ← Todos
            </button>
            <Link className="btn" to={cfg.profile(id)}>
              Ficha
            </Link>
            <button className="btn" onClick={() => window.print()}>
              🖨 Imprimir
            </button>
          </>
        )}
      </PageHead>
      <div className="card an-bar no-print">
        <label>
          Período
          <select className="an-sel" value={preset} onChange={(e) => update({ p: e.target.value === 'ano' ? null : e.target.value, from: null, to: null })} aria-label="Período">
            {PRESETS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
            <option value="tudo">Desde sempre</option>
          </select>
        </label>
        {preset === 'custom' ? (
          <>
            <Field label="De">
              <input type="date" value={from} onChange={(e) => update({ p: 'custom', from: e.target.value, to })} />
            </Field>
            <Field label="Até">
              <input type="date" value={to} onChange={(e) => update({ p: 'custom', from, to: e.target.value })} />
            </Field>
          </>
        ) : (
          <span className="muted small">{preset === 'tudo' ? `até ${dmy(today())}` : `${dmy(from)} a ${dmy(to)}`}</span>
        )}
        <div className="an-cust" style={{ minWidth: 260 }}>
          {cfg.who}
          {kind === 'customer' ? (
            <CustomerPicker value={id ? ({ id, name } as any) : null} onChange={pick} placeholder="Todos os clientes" />
          ) : (
            <SupplierPicker value={id ? ({ id, name } as any) : null} onChange={pick} placeholder="Todos os fornecedores" />
          )}
        </div>
        {!id && (
          <Field label="Procurar">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome, código ou NIF" />
          </Field>
        )}
      </div>
      {id ? (
        <Statement kind={kind} id={id} from={preset === 'tudo' ? '' : from} to={preset === 'tudo' ? today() : to} />
      ) : (
        <Balances kind={kind} from={preset === 'tudo' ? '1900-01-01' : from} to={preset === 'tudo' ? today() : to} q={dq} onPick={pick} />
      )}
    </>
  );
}

function Balances({ kind, from, to, q, onPick }: { kind: Kind; from: string; to: string; q: string; onPick: (e: any) => void }) {
  const cfg = CFG[kind];
  const [onlyOpen, setOnlyOpen] = useState(true);
  const { data = [], isFetching } = useQuery<any[]>({
    queryKey: [cfg.balances, from, to, q],
    queryFn: () => get(cfg.balances + qs({ from, to, q })),
    placeholderData: (p) => p,
  });
  const rows = onlyOpen ? data.filter((r) => Number(r.balance) !== 0) : data;
  const tot = (k: string) => rows.reduce((s, r) => s + Number(r[k]), 0);
  return (
    <>
      <div className="grid grid-kpi mt">
        <div className="card kpi">
          <div className="label">Saldo inicial</div>
          <div className="value">{eur(tot('opening'))}</div>
        </div>
        <div className="card kpi">
          <div className="label">{kind === 'customer' ? 'Faturado (débitos)' : 'Faturas recebidas (créditos)'}</div>
          <div className="value">{eur(tot(kind === 'customer' ? 'debit' : 'credit'))}</div>
        </div>
        <div className="card kpi">
          <div className="label">{kind === 'customer' ? 'Recebido e creditado' : 'Pago e creditado'}</div>
          <div className="value">{eur(tot(kind === 'customer' ? 'credit' : 'debit'))}</div>
        </div>
        <div className="card kpi">
          <div className="label">Saldo final</div>
          <div className="value">{eur(tot('balance'))}</div>
          <div className={`delta ${tot('overdue') > 0 ? 'down' : ''}`}>{eur(tot('overdue'))} vencido</div>
        </div>
      </div>
      <div className="card flush mt">
        <div className="row" style={{ padding: '10px 14px' }}>
          <label className="field check">
            <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} /> Só com saldo
          </label>
          <span className="muted small">
            {rows.length} {kind === 'customer' ? 'clientes' : 'fornecedores'} · {cfg.balanceHint}
            {isFetching ? ' · a atualizar…' : ''}
          </span>
        </div>
        <DataTable
          rows={rows}
          exportTitle={kind === 'customer' ? 'Saldos_clientes' : 'Saldos_fornecedores'}
          empty="Sem movimentos no período."
          onRow={onPick}
          columns={[
            { h: 'Código', r: (r: any) => r.code },
            { h: cfg.who, r: (r: any) => r.name },
            { h: 'NIF', r: (r: any) => r.taxId },
            { h: 'Saldo inicial', num: true, r: (r: any) => eur(r.opening) },
            { h: 'Débito', num: true, r: (r: any) => eur(r.debit) },
            { h: 'Crédito', num: true, r: (r: any) => eur(r.credit) },
            { h: 'Saldo final', num: true, r: (r: any) => <b>{eur(r.balance)}</b> },
            { h: 'Vencido', num: true, r: (r: any) => (Number(r.overdue) ? <span style={{ color: 'var(--red)' }}>{eur(r.overdue)}</span> : '') },
            { h: 'Último mov.', r: (r: any) => dmy(r.lastDate) },
          ]}
        />
      </div>
    </>
  );
}

function Statement({ kind, id, from, to }: { kind: Kind; id: string; from: string; to: string }) {
  const [sp, setSp] = useSearchParams();
  const joint = sp.get('conjunta') === '1';
  const setJoint = (v: boolean) => {
    const n = new URLSearchParams(sp);
    if (v) n.set('conjunta', '1');
    else n.delete('conjunta');
    setSp(n, { replace: true });
  };
  const { data: cp } = useQuery({
    queryKey: ['counterpart', kind, id],
    queryFn: () => get('/netting/counterpart' + qs(kind === 'customer' ? { customerId: id } : { supplierId: id })),
  });
  const other = cp?.customerId ? (kind === 'customer' ? cp.supplierId : cp.customerId) : null;
  const { data: own, isFetching } = useQuery({ queryKey: ['statement-page', kind, id, from, to], queryFn: () => get(CFG[kind].statement(id) + qs({ from, to })) });
  const otherKind: Kind = kind === 'customer' ? 'supplier' : 'customer';
  const { data: oth } = useQuery({
    queryKey: ['statement-page', otherKind, other, from, to],
    queryFn: () => get(CFG[otherKind].statement(other!) + qs({ from, to })),
    enabled: !!other && joint,
  });
  const isJoint = joint && !!other && !!oth;
  const st = isJoint ? jointStatement(own, oth, kind) : own;
  const cfg = isJoint ? JOINT : CFG[kind];
  if (!st) return <div className="card muted mt">A carregar…</div>;
  const movs = st.movements as any[];
  const sumD = movs.reduce((s, m) => s + Number(m.debit), 0);
  const sumC = movs.reduce((s, m) => s + Number(m.credit), 0);
  const final = movs.length ? movs[movs.length - 1].balance : st.openingBalance;
  const rows = [
    ...(from ? [{ id: 'opening', date: from, fullNumber: 'Saldo inicial', type: '', debit: '0', credit: '0', balance: st.openingBalance, opening: true }] : []),
    ...movs,
  ];
  return (
    <>
      {cp?.customerId && (
        <div className="alert info mt no-print" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>
            🔗 {kind === 'customer' ? 'Este cliente é também fornecedor' : 'Este fornecedor é também cliente'} (mesmo NIF {cp.taxId}). A receber <b>{eur(cp.receivable)}</b> · a
            pagar <b>{eur(cp.payable)}</b> · saldo líquido <b>{eur(cp.net)}</b>.
          </span>
          <span className="grow" />
          <label className="field check" style={{ margin: 0 }}>
            <input type="checkbox" checked={joint} onChange={(e) => setJoint(e.target.checked)} /> Ver conta conjunta
          </label>
          {Number(cp.compensable) > 0 && (
            <Link className="btn small primary" to={`/${kind === 'customer' ? 'vendas' : 'compras'}/encontro-contas?c=${cp.customerId}`}>
              🔄 Encontro de contas ({eur(cp.compensable)})
            </Link>
          )}
        </div>
      )}
      <div className="grid grid-kpi mt">
        <div className="card kpi">
          <div className="label">Saldo inicial</div>
          <div className="value">{eur(st.openingBalance)}</div>
          <div className="delta">{from ? `em ${dmy(from)}` : ''}</div>
        </div>
        <div className="card kpi">
          <div className="label">Débitos</div>
          <div className="value">{eur(sumD)}</div>
        </div>
        <div className="card kpi">
          <div className="label">Créditos</div>
          <div className="value">{eur(sumC)}</div>
        </div>
        <div className="card kpi">
          <div className="label">Saldo final</div>
          <div className="value">{eur(final)}</div>
          <div className={`delta ${Number(st.overdue) > 0 ? 'down' : ''}`}>{eur(st.overdue)} vencido hoje</div>
        </div>
      </div>
      {kind === 'customer' && !isJoint && <CustomerCredits customerId={id} />}
      <div className="card flush mt">
        <div className="muted small" style={{ padding: '10px 14px' }}>
          {movs.length} movimentos · {cfg.balanceHint}
          {isFetching ? ' · a atualizar…' : ''}
        </div>
        <DataTable
          rows={rows}
          exportTitle={kind === 'customer' ? 'Conta_corrente_cliente' : 'Conta_corrente_fornecedor'}
          empty="Sem movimentos no período."
          columns={[
            { h: 'Data', r: (m: any) => dmy(m.date) },
            {
              h: 'Documento',
              r: (m: any) => {
                if (m.opening) return <b>Saldo inicial</b>;
                const to = CFG[(m.side as Kind) ?? kind].docLink(m);
                return to ? <Link to={to}>{m.fullNumber}</Link> : m.fullNumber;
              },
            },
            { h: 'Tipo', r: (m: any) => (m.opening ? '' : cfg.typeName(m.type)) },
            ...(isJoint ? [{ h: 'Conta', r: (m: any) => (m.opening ? '' : m.side === 'supplier' ? 'Fornecedor' : 'Cliente') }] : []),
            ...(kind === 'supplier' && !isJoint ? [{ h: 'Ref. fornecedor', r: (m: any) => m.reference ?? '' }] : []),
            { h: 'Vencimento', r: (m: any) => dmy(m.dueDate) },
            { h: cfg.debit, num: true, r: (m: any) => (Number(m.debit) ? eur(m.debit) : '') },
            { h: cfg.credit, num: true, r: (m: any) => (Number(m.credit) ? eur(m.credit) : '') },
            { h: 'Saldo', num: true, r: (m: any) => <b>{eur(m.balance)}</b> },
            ...(kind === 'customer' && !isJoint ? [{ h: 'Em aberto', num: true, r: (m: any) => (m.openAmount != null && Number(m.openAmount) ? eur(m.openAmount) : '') }] : []),
          ]}
        />
      </div>
    </>
  );
}

const JOINT = {
  ...CFG.customer,
  balanceHint: 'Conta conjunta: saldo positivo = a entidade deve-nos; negativo = devemos-lhe',
  typeName: (t: string) => (CFG.customer.typeName(t) !== t ? CFG.customer.typeName(t) : CFG.supplier.typeName(t)),
};

/**
 * Junta a conta de cliente e a de fornecedor da mesma entidade, na perspetiva do cliente:
 * o que nos deve soma, o que lhe devemos abate (as faturas do fornecedor entram a crédito, os pagamentos a débito).
 */
function jointStatement(own: any, other: any, kind: Kind) {
  if (!own || !other) return null;
  const cust = kind === 'customer' ? own : other;
  const sup = kind === 'customer' ? other : own;
  const movs = [...cust.movements.map((m: any) => ({ ...m, side: 'customer' })), ...sup.movements.map((m: any) => ({ ...m, side: 'supplier' }))].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  const opening = Number(cust.openingBalance) - Number(sup.openingBalance);
  let bal = opening;
  return {
    openingBalance: opening.toFixed(2),
    overdue: (Number(cust.overdue) - Number(sup.overdue)).toFixed(2),
    movements: movs.map((m) => {
      bal += Number(m.debit) - Number(m.credit);
      return { ...m, balance: bal.toFixed(2) };
    }),
  };
}
