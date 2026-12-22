import { useQuery } from '@tanstack/react-query';
import { Fragment, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CustomerPicker, type CustomerRef, Empty, Exportable, Field, Loading, PageHead, PrintPage, SupplierPicker, type SupplierRef } from '../components/ui';
import { get, qs } from '../lib/api';
import { DOC_NAMES, dmy, eur, WEEK_DAYS } from '../lib/format';

type Kind = 'customers' | 'suppliers';
type Sort = 'divida' | 'vencido' | 'atraso' | 'vencimento' | 'nome' | 'visita';

const PURCHASE_NAMES: Record<string, string> = { VFT: 'Fatura', VNC: 'Nota de crédito' };

/** Documentos pendentes de clientes (vendas) ou de fornecedores (compras), com filtros e ordenação. */
function OpenItems({ kind }: { kind: Kind }) {
  const isC = kind === 'customers';
  const [mode, setMode] = useState<'todos' | 'entidade' | 'vendedor' | 'dia'>('todos');
  const [customer, setCustomer] = useState<CustomerRef | null>(null);
  const [supplier, setSupplier] = useState<SupplierRef | null>(null);
  const [salespersonId, setSalespersonId] = useState('');
  const [visitDay, setVisitDay] = useState('');
  const [sort, setSort] = useState<Sort>('divida');
  const [view, setView] = useState<'entidade' | 'documento'>('entidade');
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const { data: salespeople = [] } = useQuery({ queryKey: ['salespeople'], queryFn: () => get('/salespeople'), enabled: isC });
  const filters = isC
    ? {
        customerId: mode === 'entidade' ? customer?.id : undefined,
        salespersonId: mode === 'vendedor' ? salespersonId : undefined,
        visitDay: mode === 'dia' ? visitDay : undefined,
      }
    : { supplierId: mode === 'entidade' ? supplier?.id : undefined };
  const { data } = useQuery({ queryKey: ['open-items', kind, filters], queryFn: () => get(`/open-items/${kind}` + qs(filters)) });

  const groups = useMemo(() => {
    if (!data) return [];
    const byId = new Map<string, any>();
    for (const p of data.partners) byId.set(p.partnerId, { ...p, items: [] as any[] });
    for (const i of data.items) {
      const g = byId.get(i.partnerId);
      Object.assign(g, { name: i.partnerName, code: i.partnerCode, phone: i.phone, city: i.city, visitDay: i.visitDay, visitOrder: i.visitOrder });
      g.items.push(i);
      // vários estabelecimentos podem ter vendedores diferentes
      g.salesperson = [...new Set(g.items.map((x: any) => x.salesperson).filter(Boolean))].join(', ') || null;
    }
    let list = [...byId.values()];
    if (onlyOverdue) list = list.filter((g) => Number(g.overdue) > 0);
    const dayIdx = (d: string) => WEEK_DAYS.indexOf(d) + 1 || 99;
    const cmp: Record<Sort, (a: any, b: any) => number> = {
      divida: (a, b) => Number(b.total) - Number(a.total),
      vencido: (a, b) => Number(b.overdue) - Number(a.overdue) || Number(b.total) - Number(a.total),
      atraso: (a, b) => b.maxDays - a.maxDays || Number(b.total) - Number(a.total),
      vencimento: (a, b) => (a.oldestDue ?? '9999').localeCompare(b.oldestDue ?? '9999'),
      nome: (a, b) => (a.name ?? '').localeCompare(b.name ?? '', 'pt'),
      visita: (a, b) => dayIdx(a.visitDay) - dayIdx(b.visitDay) || (a.visitOrder ?? 999) - (b.visitOrder ?? 999) || (a.name ?? '').localeCompare(b.name ?? '', 'pt'),
    };
    list.sort(cmp[sort]);
    for (const g of list) g.items.sort((a: any, b: any) => (a.dueDate ?? a.date).localeCompare(b.dueDate ?? b.date));
    return list;
  }, [data, sort, onlyOverdue]);

  const docs = useMemo(() => {
    const all = groups.flatMap((g) => g.items.map((i: any) => ({ ...i, partnerTotal: g.total })));
    const list = onlyOverdue ? all.filter((i) => i.daysOverdue > 0) : all;
    if (sort === 'divida') return list.sort((a, b) => Number(b.openAmount) - Number(a.openAmount));
    if (sort === 'atraso' || sort === 'vencido') return list.sort((a, b) => b.daysOverdue - a.daysOverdue);
    if (sort === 'vencimento') return list.sort((a, b) => (a.dueDate ?? a.date).localeCompare(b.dueDate ?? b.date));
    return list; // nome / visita: a ordem dos grupos
  }, [groups, sort, onlyOverdue]);

  const shownTotal = groups.reduce((s, g) => s + Number(g.total), 0);
  const shownOverdue = groups.reduce((s, g) => s + Number(g.overdue), 0);
  const docName = (t: string) => (isC ? DOC_NAMES[t] : PURCHASE_NAMES[t]) ?? t;
  const docLink = (i: any) => (isC ? `/vendas/documentos/${i.id}` : `/compras/documentos/${i.id}`);
  const partnerLink = (id: string) => (isC ? `/clientes/${id}` : `/compras/fornecedores/${id}`);
  const late = (d: number) => (d > 0 ? <span style={{ color: d > 60 ? 'var(--red)' : 'var(--orange, #b8650a)' }}>{d} dias</span> : <span className="muted">—</span>);

  return (
    <>
      <PageHead
        title={isC ? 'Contas a receber' : 'Contas a pagar'}
        sub={isC ? 'Faturas e notas de débito por receber; notas de crédito por utilizar' : 'Faturas por pagar e notas de crédito por descontar'}
      >
        <Link className="btn no-print" to={isC ? '/financeiro/receber/conta-corrente' : '/financeiro/pagar/conta-corrente'}>
          📒 Conta corrente
        </Link>
        <Link className="btn no-print" to={isC ? '/financeiro/receber/encontro-contas' : '/financeiro/pagar/encontro-contas'}>
          🔄 Encontro de contas
        </Link>
        <PrintPage />
      </PageHead>

      <div className="card no-print">
        <div className="row" style={{ alignItems: 'flex-end', gap: 12 }}>
          <Field label="Mostrar">
            <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
              <option value="todos">Todos</option>
              <option value="entidade">{isC ? 'Por cliente' : 'Por fornecedor'}</option>
              {isC && <option value="vendedor">Por vendedor</option>}
              {isC && <option value="dia">Por dia de visita</option>}
            </select>
          </Field>
          {mode === 'entidade' && (
            <Field label={isC ? 'Cliente' : 'Fornecedor'} className="grow">
              {isC ? (
                <CustomerPicker value={customer} onChange={setCustomer} placeholder="Nome, NIF ou código" />
              ) : (
                <SupplierPicker value={supplier} onChange={setSupplier} placeholder="Nome, NIF ou código" />
              )}
            </Field>
          )}
          {mode === 'vendedor' && (
            <Field label="Vendedor">
              <select value={salespersonId} onChange={(e) => setSalespersonId(e.target.value)}>
                <option value="">Escolha…</option>
                {salespeople.map((s: any) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
                <option value="none">Sem vendedor</option>
              </select>
            </Field>
          )}
          {mode === 'dia' && (
            <Field label="Dia da visita">
              <select value={visitDay} onChange={(e) => setVisitDay(e.target.value)}>
                <option value="">Escolha…</option>
                {WEEK_DAYS.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Ordenar por">
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="divida">Valor da dívida (maior primeiro)</option>
              <option value="vencido">Valor vencido</option>
              <option value="atraso">Dias de atraso</option>
              <option value="vencimento">Data de vencimento</option>
              <option value="nome">Nome</option>
              {isC && <option value="visita">Dia e ordem de visita</option>}
            </select>
          </Field>
          <Field label="Ver">
            <select value={view} onChange={(e) => setView(e.target.value as typeof view)}>
              <option value="entidade">{isC ? 'Por cliente (totais)' : 'Por fornecedor (totais)'}</option>
              <option value="documento">Documento a documento</option>
            </select>
          </Field>
          <label className="row small" style={{ gap: 6, paddingBottom: 10 }}>
            <input type="checkbox" checked={onlyOverdue} onChange={(e) => setOnlyOverdue(e.target.checked)} /> Só vencidos
          </label>
        </div>
      </div>

      <div className="grid grid-kpi mt">
        <div className="card kpi">
          <div className="label">{isC ? 'Total por receber' : 'Total por pagar'}</div>
          <div className="value">{eur(shownTotal)}</div>
        </div>
        <div className="card kpi">
          <div className="label">Vencido</div>
          <div className="value" style={{ color: shownOverdue > 0 ? 'var(--red)' : undefined }}>
            {eur(shownOverdue)}
          </div>
        </div>
        <div className="card kpi">
          <div className="label">{isC ? 'Clientes' : 'Fornecedores'}</div>
          <div className="value">{groups.length}</div>
        </div>
        <div className="card kpi">
          <div className="label">Documentos</div>
          <div className="value">{groups.reduce((s, g) => s + g.items.length, 0)}</div>
        </div>
      </div>

      <div className="card flush mt">
        {!data ? (
          <Loading />
        ) : !groups.length ? (
          <Empty>Sem documentos em aberto.</Empty>
        ) : view === 'entidade' ? (
          <Exportable>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th style={{ width: 28 }} />
                    <th>{isC ? 'Cliente' : 'Fornecedor'}</th>
                    {isC && <th>Vendedor</th>}
                    {isC && <th>Visita</th>}
                    <th className="num">Doc.</th>
                    <th>Venc. mais antigo</th>
                    <th className="num">Atraso</th>
                    <th className="num">Vencido</th>
                    <th className="num">Em dívida</th>
                    <th className="no-print" />
                  </tr>
                </thead>
                <tbody>
                  {groups.map((g) => (
                    <Fragment key={g.partnerId}>
                      <tr className="click" onClick={() => setExpanded((x) => ({ ...x, [g.partnerId]: !x[g.partnerId] }))}>
                        <td>{expanded[g.partnerId] ? '▾' : '▸'}</td>
                        <td>
                          <Link to={partnerLink(g.partnerId)} onClick={(e) => e.stopPropagation()}>
                            <strong>{g.name}</strong>
                          </Link>
                          <div className="muted small">{[g.city, g.phone].filter(Boolean).join(' · ')}</div>
                        </td>
                        {isC && <td>{g.salesperson ?? <span className="muted">—</span>}</td>}
                        {isC && <td>{g.visitDay ? `${g.visitDay}${g.visitOrder ? ` · ${g.visitOrder}.º` : ''}` : <span className="muted">—</span>}</td>}
                        <td className="num">{g.count}</td>
                        <td>{dmy(g.oldestDue)}</td>
                        <td className="num">{late(g.maxDays)}</td>
                        <td className="num" style={{ color: Number(g.overdue) > 0 ? 'var(--red)' : undefined }}>
                          {Number(g.overdue) ? eur(g.overdue) : ''}
                        </td>
                        <td className="num">
                          <strong>{eur(g.total)}</strong>
                        </td>
                        <td className="no-print" style={{ textAlign: 'right' }}>
                          {isC && Number(g.total) > 0 && (
                            <Link className="btn" to={`/vendas/recibos?customer=${g.partnerId}`} onClick={(e) => e.stopPropagation()}>
                              Receber
                            </Link>
                          )}
                          {!isC && Number(g.total) > 0 && (
                            <Link className="btn" to={`/financeiro/pagar/pagamentos?supplier=${g.partnerId}`} onClick={(e) => e.stopPropagation()}>
                              Pagar
                            </Link>
                          )}
                        </td>
                      </tr>
                      {expanded[g.partnerId] &&
                        g.items.map((i: any) => (
                          <tr key={i.id} className="sub-row">
                            <td />
                            <td colSpan={isC ? 3 : 1}>
                              <Link to={docLink(i)}>{i.fullNumber}</Link>{' '}
                              <span className="muted small">
                                · {docName(i.documentType)}
                                {i.supplierReference ? ` · ref. ${i.supplierReference}` : ''} · {dmy(i.date)}
                                {i.siteName ? ` · ${i.siteName}` : ''}
                                {i.siteName && i.salesperson ? ` (${i.salesperson})` : ''}
                              </span>
                            </td>
                            <td className="num muted small">{eur(i.grossTotal)}</td>
                            <td>{dmy(i.dueDate)}</td>
                            <td className="num">{late(i.daysOverdue)}</td>
                            <td />
                            <td className="num">{eur(i.openAmount)}</td>
                            <td className="no-print" />
                          </tr>
                        ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </Exportable>
        ) : (
          <Exportable>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Documento</th>
                    <th>{isC ? 'Cliente' : 'Fornecedor'}</th>
                    <th>Data</th>
                    <th>Vencimento</th>
                    <th className="num">Atraso</th>
                    <th className="num">Total</th>
                    <th className="num">Pendente</th>
                  </tr>
                </thead>
                <tbody>
                  {docs.map((i: any) => (
                    <tr key={i.id}>
                      <td>
                        <Link to={docLink(i)}>
                          <strong>{i.fullNumber}</strong>
                        </Link>
                        <div className="muted small">
                          {docName(i.documentType)}
                          {i.supplierReference ? ` · ref. ${i.supplierReference}` : ''}
                        </div>
                      </td>
                      <td>
                        <Link to={partnerLink(i.partnerId)}>{i.partnerName}</Link>
                        {isC && <div className="muted small">{[i.siteName, i.salesperson, i.visitDay].filter(Boolean).join(' · ')}</div>}
                      </td>
                      <td>{dmy(i.date)}</td>
                      <td>{dmy(i.dueDate)}</td>
                      <td className="num">{late(i.daysOverdue)}</td>
                      <td className="num">{eur(i.grossTotal)}</td>
                      <td className="num">
                        <strong>{eur(i.openAmount)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Exportable>
        )}
      </div>
    </>
  );
}

export const CustomerOpenItems = () => <OpenItems key="c" kind="customers" />;
export const SupplierOpenItems = () => <OpenItems key="s" kind="suppliers" />;
