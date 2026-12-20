import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { dmy, eur, today } from '../../lib/format';
import { BarList, C_CUR, ChartCard, ChartGrid, ColumnChart, Kpi, KpiGrid } from '../../components/charts';
import { Badge, DataTable, Field, Loading, Modal, useAction } from '../../components/ui';
import { FinHead, n, useFin } from './common';

export function FixedAssets() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const [at, setAt] = useState(today());
  const { data } = useFin('/finance/assets', { at });
  const { data: vehicles = [] } = useQuery({ queryKey: ['vehicles'], queryFn: () => get<any[]>('/vehicles') });
  const { data: centers = [] } = useFin<any[]>('/finance/cost-centers');
  const [edit, setEdit] = useState<any>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const { data: sch } = useFin(`/finance/assets/${openId}`, {}, !!openId);
  const refresh = () => qc.invalidateQueries({ queryKey: ['fin'] });
  if (!data) return <Loading />;
  const cat = (acc: string) => data.categories.find((c: any) => c.account === acc);
  return (
    <>
      <FinHead
        title="🏗️ Imobilizado"
        sub="Ativos fixos tangíveis e intangíveis, com depreciação em quotas constantes. A aquisição e as depreciações mensais entram na contabilidade automaticamente."
      >
        <input type="date" value={at} onChange={(e) => setAt(e.target.value)} aria-label="Data" />
        {can('MANAGER') && (
          <button
            className="btn primary"
            onClick={() =>
              setEdit({
                code: '',
                description: '',
                account: '433',
                acquisitionDate: today(),
                value: '',
                residual: '0',
                lifeYears: '8',
                vehicleId: '',
                costCenterId: '',
                supplierName: '',
                notes: '',
              })
            }
          >
            + Novo bem
          </button>
        )}
      </FinHead>
      <KpiGrid>
        <Kpi label="Valor de aquisição" value={data.totals.value} />
        <Kpi label="Depreciações acumuladas" value={data.totals.accumulated} />
        <Kpi label="Valor líquido contabilístico" value={data.totals.netBook} />
        <Kpi label={`Depreciações de ${at.slice(0, 4)}`} value={data.totals.yearDepreciation} />
      </KpiGrid>
      {data.byCategory.length > 0 && (
        <ChartCard title="Valor líquido por categoria">
          <BarList
            items={data.byCategory.map((c: any) => ({ id: c.account, label: `${c.account} · ${c.name}`, value: c.netBook, sub: `${c.count} bens · aquisição ${eur(c.value)}` }))}
          />
        </ChartCard>
      )}
      <div className="card" style={{ marginTop: 16 }}>
        <DataTable
          rows={data.items}
          empty="Sem bens registados."
          onRow={(a: any) => setOpenId(a.id)}
          columns={[
            { h: 'Código', r: (a: any) => a.code },
            { h: 'Bem', r: (a: any) => `${a.description}${a.plate ? ` · ${a.plate}` : ''}` },
            { h: 'Categoria', r: (a: any) => a.category },
            { h: 'Aquisição', r: (a: any) => dmy(a.acquisitionDate) },
            { h: 'Valor', r: (a: any) => eur(a.value), num: true },
            { h: 'Vida útil', r: (a: any) => `${n(a.lifeYears)} anos`, num: true },
            { h: 'Dep. mensal', r: (a: any) => eur(a.monthly), num: true },
            { h: 'Acumulado', r: (a: any) => eur(a.accumulated), num: true },
            { h: 'Valor líquido', r: (a: any) => <strong>{eur(a.netBook)}</strong>, num: true },
            { h: '', r: (a: any) => (a.disposalDate ? <Badge label={`Abatido ${dmy(a.disposalDate)}`} /> : a.fully ? <Badge color="blue" label="Totalmente depreciado" /> : '') },
          ]}
        />
      </div>
      {openId && sch && (
        <Modal
          title={`${sch.code} · ${sch.description}`}
          onClose={() => setOpenId(null)}
          footer={
            can('MANAGER') && (
              <>
                <button
                  className="btn danger"
                  disabled={busy}
                  onClick={() =>
                    confirm('Apagar este bem? As depreciações deixam de constar da contabilidade.') &&
                    run(async () => {
                      await del(`/finance/assets/${sch.id}`);
                      setOpenId(null);
                      refresh();
                    }, 'Bem apagado')
                  }
                >
                  Apagar
                </button>
                <button
                  className="btn primary"
                  onClick={() => {
                    setEdit({
                      ...sch,
                      vehicleId: sch.vehicleId ?? '',
                      costCenterId: sch.costCenterId ?? '',
                      disposalDate: sch.disposalDate ?? '',
                      value: String(n(sch.value)),
                      residual: String(n(sch.residual)),
                      lifeYears: String(n(sch.lifeYears)),
                    });
                    setOpenId(null);
                  }}
                >
                  Editar
                </button>
              </>
            )
          }
        >
          <div className="muted" style={{ marginBottom: 8 }}>
            {eur(sch.value)} · {n(sch.lifeYears)} anos · {eur(sch.monthly)} por mês · {sch.months} meses
          </div>
          <DataTable
            rows={sch.years}
            exportTitle={`Mapa de depreciações ${sch.code}`}
            columns={[
              { h: 'Ano', r: (y: any) => y.year },
              { h: 'Depreciação', r: (y: any) => eur(y.depreciation), num: true },
              { h: 'Acumulado', r: (y: any) => eur(y.accumulated), num: true },
              { h: 'Valor líquido', r: (y: any) => eur(y.netBook), num: true },
            ]}
          />
        </Modal>
      )}
      {edit && (
        <Modal
          title={edit.id ? `Editar ${edit.code}` : 'Novo bem'}
          onClose={() => setEdit(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const body = {
                    code: edit.code,
                    description: edit.description,
                    account: edit.account,
                    acquisitionDate: edit.acquisitionDate,
                    value: String(n(String(edit.value).replace(',', '.'))),
                    residual: String(n(String(edit.residual).replace(',', '.'))),
                    lifeYears: String(n(String(edit.lifeYears).replace(',', '.'))),
                    vehicleId: edit.vehicleId || null,
                    costCenterId: edit.costCenterId || null,
                    supplierName: edit.supplierName ?? '',
                    disposalDate: edit.disposalDate || null,
                    notes: edit.notes ?? '',
                  };
                  if (edit.id) await put(`/finance/assets/${edit.id}`, body);
                  else await post('/finance/assets', body);
                  setEdit(null);
                  refresh();
                }, 'Bem gravado')
              }
            >
              Gravar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Código">
              <input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} placeholder="ex.: EQ-003" />
            </Field>
            <Field label="Descrição" className="span-2">
              <input value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
            </Field>
            <Field label="Categoria">
              <select value={edit.account} onChange={(e) => setEdit({ ...edit, account: e.target.value, lifeYears: String(cat(e.target.value)?.years ?? edit.lifeYears) })}>
                {data.categories.map((c: any) => (
                  <option key={c.account} value={c.account}>
                    {c.account} · {c.name} ({c.years} anos)
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Data de aquisição">
              <input type="date" value={edit.acquisitionDate} onChange={(e) => setEdit({ ...edit, acquisitionDate: e.target.value })} />
            </Field>
            <Field label="Valor de aquisição (sem IVA)">
              <input value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })} />
            </Field>
            <Field label="Valor residual">
              <input value={edit.residual} onChange={(e) => setEdit({ ...edit, residual: e.target.value })} />
            </Field>
            <Field label="Vida útil (anos)">
              <input value={edit.lifeYears} onChange={(e) => setEdit({ ...edit, lifeYears: e.target.value })} />
            </Field>
            <Field label="Fornecedor">
              <input value={edit.supplierName} onChange={(e) => setEdit({ ...edit, supplierName: e.target.value })} />
            </Field>
            {edit.account === '434' && (
              <Field label="Viatura">
                <select value={edit.vehicleId} onChange={(e) => setEdit({ ...edit, vehicleId: e.target.value })}>
                  <option value="">—</option>
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.plate} · {v.description}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Centro de custo">
              <select value={edit.costCenterId} onChange={(e) => setEdit({ ...edit, costCenterId: e.target.value })}>
                <option value="">— (custo indireto)</option>
                {centers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {c.name}
                  </option>
                ))}
              </select>
            </Field>
            {edit.id && (
              <Field label="Data de abate / venda">
                <input type="date" value={edit.disposalDate} onChange={(e) => setEdit({ ...edit, disposalDate: e.target.value })} />
              </Field>
            )}
          </div>
          <div className="muted small">
            Vidas úteis sugeridas de acordo com as taxas do Decreto Regulamentar 25/2009. A aquisição é lançada a crédito de fornecedores de investimentos (2711).
          </div>
        </Modal>
      )}
    </>
  );
}

export function Vehicles() {
  const { data } = useFin<any[]>('/finance/assets/vehicles');
  if (!data) return <Loading />;
  return (
    <>
      <FinHead title="🚚 Viaturas e equipamentos" sub="Frota da empresa: viaturas próprias (imobilizado), em leasing ou em renting" />
      <KpiGrid>
        {['Própria', 'Leasing', 'Renting', '—'].map((o) => {
          const c = data.filter((v) => v.ownership === o).length;
          return c ? <Kpi key={o} label={o === '—' ? 'Sem registo' : o} value={c} fmt={(v) => String(v)} /> : null;
        })}
      </KpiGrid>
      <div className="card">
        <DataTable
          rows={data}
          empty="Sem viaturas. Registe-as em Logística › Operadores logísticos e transportadores."
          columns={[
            { h: 'Matrícula', r: (v: any) => v.plate },
            { h: 'Viatura', r: (v: any) => v.description },
            { h: 'Motorista', r: (v: any) => v.driver ?? '' },
            {
              h: 'Regime',
              r: (v: any) => <Badge color={v.ownership === 'Própria' ? 'green' : v.ownership === '—' ? '' : 'blue'} label={v.ownership === '—' ? 'Sem registo' : v.ownership} />,
            },
            { h: 'Valor líquido', r: (v: any) => (v.assets.length ? eur(v.assets.reduce((a: number, x: any) => a + x.netBook, 0)) : ''), num: true },
            { h: 'Renda mensal', r: (v: any) => (v.leases.length ? eur(v.leases.reduce((a: number, x: any) => a + n(x.monthly), 0)) : ''), num: true },
            { h: 'Peso bruto', r: (v: any) => `${n(v.grossKg).toLocaleString('pt-PT')} kg`, num: true },
          ]}
        />
      </div>
    </>
  );
}

export function Leases() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { data } = useFin<any[]>('/finance/assets/leases');
  const { data: vehicles = [] } = useQuery({ queryKey: ['vehicles'], queryFn: () => get<any[]>('/vehicles') });
  const [edit, setEdit] = useState<any>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['fin'] });
  const active = (data ?? []).filter((l) => l.active);
  return (
    <>
      <FinHead
        title="📃 Leasing e renting"
        sub="Contratos de locação: as rendas entram no calendário de pagamentos e nos compromissos. Registe o pagamento de cada renda na tesouraria (categoria Rendas)."
      >
        {can('MANAGER') && (
          <button
            className="btn primary"
            onClick={() =>
              setEdit({ kind: 'RENTING', description: '', lessor: '', vehicleId: '', startDate: today(), months: 48, monthly: '', residual: '0', notes: '', active: true })
            }
          >
            + Novo contrato
          </button>
        )}
      </FinHead>
      <KpiGrid>
        <Kpi label="Contratos ativos" value={active.length} fmt={(v) => String(v)} />
        <Kpi label="Rendas mensais" value={active.reduce((a, l) => a + n(l.monthly), 0)} />
        <Kpi label="Valor por vencer" value={active.reduce((a, l) => a + n(l.remaining), 0)} />
      </KpiGrid>
      <div className="card">
        <DataTable
          rows={data}
          empty="Sem contratos."
          onRow={can('MANAGER') ? (l: any) => setEdit({ ...l, vehicleId: l.vehicleId ?? '', monthly: String(n(l.monthly)), residual: String(n(l.residual)) }) : undefined}
          columns={[
            { h: 'Tipo', r: (l: any) => (l.kind === 'LEASING' ? 'Leasing' : 'Renting') },
            { h: 'Bem', r: (l: any) => `${l.description}${l.plate ? ` · ${l.plate}` : ''}` },
            { h: 'Locador', r: (l: any) => l.lessor },
            { h: 'Início', r: (l: any) => dmy(l.startDate) },
            { h: 'Fim', r: (l: any) => dmy(l.endDate) },
            { h: 'Renda', r: (l: any) => eur(l.monthly), num: true },
            { h: 'Pagas', r: (l: any) => `${l.paidMonths}/${l.months}`, num: true },
            { h: 'Por vencer', r: (l: any) => eur(l.remaining), num: true },
            { h: '', r: (l: any) => (l.active ? '' : <Badge label="Terminado" />) },
          ]}
        />
      </div>
      {edit && (
        <Modal
          title={edit.id ? 'Editar contrato' : 'Novo contrato'}
          onClose={() => setEdit(null)}
          footer={
            <>
              {edit.id && (
                <button
                  className="btn danger"
                  disabled={busy}
                  onClick={() =>
                    confirm('Apagar este contrato?') &&
                    run(async () => {
                      await del(`/finance/assets/leases/${edit.id}`);
                      setEdit(null);
                      refresh();
                    }, 'Contrato apagado')
                  }
                >
                  Apagar
                </button>
              )}
              <button
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const body = {
                      kind: edit.kind,
                      description: edit.description,
                      lessor: edit.lessor,
                      vehicleId: edit.vehicleId || null,
                      startDate: edit.startDate,
                      months: Number(edit.months),
                      monthly: String(n(String(edit.monthly).replace(',', '.'))),
                      residual: String(n(String(edit.residual).replace(',', '.'))),
                      notes: edit.notes ?? '',
                      active: edit.active,
                    };
                    if (edit.id) await put(`/finance/assets/leases/${edit.id}`, body);
                    else await post('/finance/assets/leases', body);
                    setEdit(null);
                    refresh();
                  }, 'Contrato gravado')
                }
              >
                Gravar
              </button>
            </>
          }
        >
          <div className="form-grid">
            <Field label="Tipo">
              <select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })}>
                <option value="RENTING">Renting (aluguer operacional)</option>
                <option value="LEASING">Leasing (locação financeira)</option>
              </select>
            </Field>
            <Field label="Bem" className="span-2">
              <input value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
            </Field>
            <Field label="Locador">
              <input value={edit.lessor} onChange={(e) => setEdit({ ...edit, lessor: e.target.value })} />
            </Field>
            <Field label="Viatura">
              <select value={edit.vehicleId} onChange={(e) => setEdit({ ...edit, vehicleId: e.target.value })}>
                <option value="">—</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.plate} · {v.description}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="1.ª renda">
              <input type="date" value={edit.startDate} onChange={(e) => setEdit({ ...edit, startDate: e.target.value })} />
            </Field>
            <Field label="N.º de rendas (meses)">
              <input type="number" value={edit.months} onChange={(e) => setEdit({ ...edit, months: e.target.value })} />
            </Field>
            <Field label="Renda mensal (sem IVA)">
              <input value={edit.monthly} onChange={(e) => setEdit({ ...edit, monthly: e.target.value })} />
            </Field>
            {edit.kind === 'LEASING' && (
              <Field label="Valor residual">
                <input value={edit.residual} onChange={(e) => setEdit({ ...edit, residual: e.target.value })} />
              </Field>
            )}
            {edit.id && (
              <label className="check">
                <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Ativo
              </label>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

export function Capex() {
  const { data } = useFin('/finance/assets/capex');
  if (!data) return <Loading />;
  const years = data.years;
  return (
    <>
      <FinHead title="📐 CAPEX" sub="Investimento em ativos fixos por ano e por categoria" />
      <ChartGrid>
        <ChartCard title="Investimento por ano">
          <ColumnChart labels={years.map((y: any) => String(y.year))} series={[{ name: 'CAPEX', values: years.map((y: any) => y.total), color: C_CUR }]} />
        </ChartCard>
        <ChartCard title="Por categoria (todos os anos)">
          <BarList
            items={Object.values(
              years
                .flatMap((y: any) => y.byCategory)
                .reduce((m: Record<string, any>, c: any) => {
                  m[c.account] = { id: c.account, label: `${c.account} · ${c.name}`, value: (m[c.account]?.value ?? 0) + c.value };
                  return m;
                }, {}),
            )}
          />
        </ChartCard>
      </ChartGrid>
      <div className="card" style={{ marginTop: 16 }}>
        <DataTable
          rows={years.flatMap((y: any) => y.byCategory.map((c: any) => ({ ...c, year: y.year, id: `${y.year}-${c.account}` })))}
          empty="Sem investimentos registados."
          columns={[
            { h: 'Ano', r: (r: any) => r.year },
            { h: 'Categoria', r: (r: any) => `${r.account} · ${r.name}` },
            { h: 'Bens', r: (r: any) => r.count, num: true },
            { h: 'Investimento', r: (r: any) => eur(r.value), num: true },
          ]}
        />
      </div>
    </>
  );
}
