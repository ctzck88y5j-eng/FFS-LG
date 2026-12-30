import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BarList, ChartCard, ChartGrid, fmtInt, fmtPct, Kpi, KpiGrid } from '../../components/charts';
import { FamilySelect, useFamilies } from '../../components/families';
import { Badge, CustomerPicker, type CustomerRef, DataTable, Field, Loading, Modal, PageHead, ProductPicker, type ProductRef, useAction } from '../../components/ui';
import { del, get, post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { dmy, eur, today } from '../../lib/format';
import { n, pctTxt, useFin, usePeriod } from '../finance/common';
import { Chips } from '../Targets';
import { CHANNELS, RefSelect, useSalesRefs } from './common';

const dec = (v: unknown) => String(Number(String(v ?? '').replace(',', '.')) || 0);
const STATE_COLOR: Record<string, string> = {
  'Em vigor': 'green',
  'Em curso': 'green',
  'A terminar': 'orange',
  Agendado: 'blue',
  Agendada: 'blue',
  Expirado: 'red',
  Terminada: 'gray',
  Inativo: 'gray',
  Inativa: 'gray',
};
const StateBadge = ({ s }: { s: string }) => <Badge color={STATE_COLOR[s] ?? 'gray'} label={s} />;

// ───────────── Tabelas de preços ─────────────

function PriceListView({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { data: pl } = useFin(`/commercial/price-lists/${id}`);
  const [prod, setProd] = useState<ProductRef | null>(null);
  const [item, setItem] = useState({ price: '', discountPct: '0', minQty: '0' });
  const [fill, setFill] = useState({ pct: '0', familyId: '', overwrite: false });
  const refresh = () => qc.invalidateQueries({ queryKey: ['fin'] });
  if (!pl) return null;
  return (
    <Modal wide title={`Tabela ${pl.code} · ${pl.name}`} onClose={onClose}>
      {can('MANAGER') && (
        <>
          <div className="form-grid">
            <Field label="Artigo" className="span-2">
              <ProductPicker
                value={prod}
                onChange={(p) => {
                  setProd(p);
                  if (p) setItem({ ...item, price: String(Number((p as any).price ?? 0)) });
                }}
              />
            </Field>
            <Field label="Preço s/ IVA">
              <input inputMode="decimal" value={item.price} onChange={(e) => setItem({ ...item, price: e.target.value })} />
            </Field>
            <Field label="Desconto %">
              <input inputMode="decimal" value={item.discountPct} onChange={(e) => setItem({ ...item, discountPct: e.target.value })} />
            </Field>
            <Field label="A partir de (qtd.)">
              <input inputMode="decimal" value={item.minQty} onChange={(e) => setItem({ ...item, minQty: e.target.value })} />
            </Field>
            <button
              className="btn primary"
              style={{ alignSelf: 'flex-end' }}
              disabled={busy || !prod || !item.price}
              onClick={() =>
                run(async () => {
                  await put(`/commercial/price-lists/${id}/items`, { productId: prod!.id, price: dec(item.price), discountPct: dec(item.discountPct), minQty: dec(item.minQty) });
                  setProd(null);
                  refresh();
                }, 'Preço guardado')
              }
            >
              Acrescentar
            </button>
          </div>
          <details className="mt">
            <summary>Preencher a partir do PVP dos artigos</summary>
            <div className="form-grid">
              <Field label="Ajuste sobre o PVP (%)">
                <input inputMode="decimal" value={fill.pct} onChange={(e) => setFill({ ...fill, pct: e.target.value })} placeholder="-5 = 5% abaixo" />
              </Field>
              <Field label="Só a família">
                <FamilySelect value={fill.familyId} onChange={(v) => setFill({ ...fill, familyId: v })} empty="Todas" />
              </Field>
              <label className="field check">
                <input type="checkbox" checked={fill.overwrite} onChange={(e) => setFill({ ...fill, overwrite: e.target.checked })} /> Substituir preços existentes
              </label>
              <button
                className="btn"
                style={{ alignSelf: 'flex-end' }}
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const r = await post(`/commercial/price-lists/${id}/fill`, { pct: dec(fill.pct), familyId: fill.familyId || undefined, overwrite: fill.overwrite });
                    refresh();
                    return r;
                  }, 'Tabela preenchida')
                }
              >
                Preencher
              </button>
            </div>
          </details>
        </>
      )}
      <DataTable
        rows={pl.items}
        empty="Tabela sem artigos. Os artigos sem linha usam o PVP com o ajuste global da tabela."
        columns={[
          { h: 'Código', r: (i: any) => i.code },
          { h: 'Artigo', r: (i: any) => i.description },
          { h: 'PVP', r: (i: any) => eur(i.base), num: true },
          { h: 'Preço tabela', r: (i: any) => <strong>{eur(i.price)}</strong>, num: true },
          { h: 'Dif.', r: (i: any) => pctTxt(i.diffPct), num: true },
          { h: 'Desc.', r: (i: any) => pctTxt(n(i.discountPct)), num: true },
          { h: 'Qtd. mín.', r: (i: any) => n(i.minQty) || '', num: true },
          { h: 'Margem', r: (i: any) => <span style={{ color: (i.marginPct ?? 100) < 10 ? '#c62828' : undefined }}>{pctTxt(i.marginPct)}</span>, num: true },
          ...(can('MANAGER')
            ? [
                {
                  h: '',
                  r: (i: any) => (
                    <button
                      className="btn small danger"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        run(async () => {
                          await del(`/commercial/price-lists/${id}/items/${i.id}`);
                          refresh();
                        });
                      }}
                    >
                      ×
                    </button>
                  ),
                },
              ]
            : []),
        ]}
      />
    </Modal>
  );
}

export function PriceLists() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { data } = useFin('/commercial/price-lists');
  const [edit, setEdit] = useState<any | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const save = () =>
    run(async () => {
      const body = {
        code: edit.code,
        name: edit.name,
        validFrom: edit.validFrom || null,
        validTo: edit.validTo || null,
        adjustPct: dec(edit.adjustPct),
        notes: edit.notes ?? '',
        active: edit.active ?? true,
      };
      const r = edit.id ? await put(`/commercial/price-lists/${edit.id}`, body) : await post('/commercial/price-lists', body);
      qc.invalidateQueries();
      setEdit(null);
      if (!edit.id) setOpen(r.id);
    }, 'Tabela guardada');
  if (!data) return <Loading />;
  return (
    <>
      <PageHead
        title="🏷️ Tabelas de preços"
        sub="Tabelas de preços de venda atribuídas a clientes ou grupos. Ordem de aplicação: preço do cliente › campanha › tabela › PVP do artigo."
      >
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setEdit({ code: '', name: '', adjustPct: '0', validFrom: '', validTo: '', active: true })}>
            + Nova tabela
          </button>
        )}
      </PageHead>
      <DataTable
        rows={data}
        empty="Sem tabelas. Crie, por exemplo, «Revenda», «Horeca» ou «Exportação»."
        onRow={(r: any) => setOpen(r.id)}
        columns={[
          { h: 'Código', r: (r: any) => r.code },
          { h: 'Tabela', r: (r: any) => <strong>{r.name}</strong> },
          { h: 'Validade', r: (r: any) => (r.validFrom || r.validTo ? `${r.validFrom ? dmy(r.validFrom) : '…'} – ${r.validTo ? dmy(r.validTo) : '…'}` : 'Sempre') },
          { h: 'Ajuste global', r: (r: any) => pctTxt(n(r.adjustPct)), num: true },
          { h: 'Artigos', r: (r: any) => r.items, num: true },
          { h: 'Clientes', r: (r: any) => r.customers, num: true },
          { h: 'Grupos', r: (r: any) => r.groups, num: true },
          { h: 'Estado', r: (r: any) => (r.active ? <Badge color="green" label="Ativa" /> : <Badge label="Inativa" />) },
          ...(can('MANAGER')
            ? [
                {
                  h: '',
                  r: (r: any) => (
                    <button
                      className="btn small"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEdit({ ...r, adjustPct: String(n(r.adjustPct)), validFrom: r.validFrom ?? '', validTo: r.validTo ?? '' });
                      }}
                    >
                      Editar
                    </button>
                  ),
                },
              ]
            : []),
        ]}
      />
      {open && <PriceListView id={open} onClose={() => setOpen(null)} />}
      {edit && (
        <Modal
          title={edit.id ? `Editar ${edit.name}` : 'Nova tabela de preços'}
          onClose={() => setEdit(null)}
          footer={
            <>
              {edit.id && (
                <button
                  className="btn danger"
                  disabled={busy}
                  onClick={() =>
                    confirm('Apagar esta tabela? Clientes e grupos passam a usar o PVP.') &&
                    run(async () => {
                      await del(`/commercial/price-lists/${edit.id}`);
                      qc.invalidateQueries();
                      setEdit(null);
                    }, 'Tabela apagada')
                  }
                >
                  Apagar
                </button>
              )}
              <button className="btn primary" disabled={busy || !edit.code || !edit.name} onClick={save}>
                Guardar
              </button>
            </>
          }
        >
          <div className="form-grid">
            <Field label="Código">
              <input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} />
            </Field>
            <Field label="Nome">
              <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label="Válida de">
              <input type="date" value={edit.validFrom} onChange={(e) => setEdit({ ...edit, validFrom: e.target.value })} />
            </Field>
            <Field label="Até">
              <input type="date" value={edit.validTo} onChange={(e) => setEdit({ ...edit, validTo: e.target.value })} />
            </Field>
            <Field label="Ajuste global sobre o PVP (%)">
              <input inputMode="decimal" value={edit.adjustPct} onChange={(e) => setEdit({ ...edit, adjustPct: e.target.value })} />
            </Field>
            <label className="field check">
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Ativa
            </label>
          </div>
        </Modal>
      )}
    </>
  );
}

// ───────────── Preços personalizados ─────────────

export function CustomerSpecialPrices() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data } = useFin<any[]>('/commercial/customer-prices');
  const [q, setQ] = useState('');
  const [add, setAdd] = useState<{ c: CustomerRef | null; p: ProductRef | null; mode: 'PRICE' | 'DISCOUNT'; price: string; discountPct: string; from: string; to: string } | null>(
    null,
  );
  const blank = () => ({ c: null, p: null, mode: 'PRICE' as const, price: '', discountPct: '', from: today(), to: `${today().slice(0, 4)}-12-31` });
  if (!data) return <Loading />;
  const rows = q ? data.filter((r) => `${r.customer_name} ${r.code} ${r.description}`.toLowerCase().includes(q.toLowerCase())) : data;
  return (
    <>
      <PageHead
        title="🤝 Preços especiais por cliente"
        sub="Preço fixo ou Desc. 1 acordado com cada cliente, válido do dia em que é carregado até ao fim do ano — no fim do ano o programa avisa e pergunta se prolonga"
      >
        <button className="btn primary" onClick={() => setAdd(blank())}>
          + Preço especial
        </button>
      </PageHead>
      <KpiGrid>
        <Kpi label="Preços personalizados" value={data.length} fmt={fmtInt} />
        <Kpi label="Clientes com preços" value={new Set(data.map((r) => r.customerId)).size} fmt={fmtInt} />
        <Kpi label="A terminar / terminados" value={data.filter((r) => r.state === 'A terminar' || r.state === 'Expirado').length} fmt={fmtInt} tone="warn" />
        <Kpi label="Abaixo de 10% de margem" value={data.filter((r) => (r.marginPct ?? 100) < 10).length} fmt={fmtInt} tone="warn" />
      </KpiGrid>
      <div className="card" style={{ marginBottom: 12 }}>
        <Field label="Pesquisar">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cliente ou artigo" />
        </Field>
      </div>
      <DataTable
        rows={rows}
        empty="Sem preços personalizados."
        onRow={(r: any) => nav(`/clientes/${r.customerId}`)}
        columns={[
          { h: 'Cliente', r: (r: any) => <strong>{r.customer_name}</strong> },
          { h: 'Artigo', r: (r: any) => `${r.code} · ${r.description}` },
          { h: 'PVP', r: (r: any) => eur(r.base), num: true },
          { h: 'Tipo', r: (r: any) => (r.mode === 'DISCOUNT' ? 'Desc. 1' : 'Preço fixo') },
          { h: 'Preço', r: (r: any) => (r.mode === 'DISCOUNT' ? '—' : eur(r.price)), num: true },
          { h: 'Desc.', r: (r: any) => (r.discountPct != null ? pctTxt(n(r.discountPct)) : '—'), num: true },
          { h: 'Preço líquido', r: (r: any) => eur(r.net), num: true },
          { h: 'Validade', r: (r: any) => (r.endDate ? `${dmy(r.startDate)} – ${dmy(r.endDate)}` : 'Sem validade') },
          {
            h: 'Estado',
            r: (r: any) => <Badge label={r.state} color={r.state === 'Expirado' ? 'red' : r.state === 'A terminar' ? 'orange' : r.state === 'Em vigor' ? 'green' : undefined} />,
          },
          { h: 'Dif. PVP', r: (r: any) => pctTxt(r.diffPct), num: true },
          { h: 'Margem', r: (r: any) => <span style={{ color: (r.marginPct ?? 100) < 10 ? '#c62828' : undefined }}>{pctTxt(r.marginPct)}</span>, num: true },
          {
            h: '',
            r: (r: any) => (
              <button
                className="btn small danger"
                disabled={busy}
                onClick={(e) => {
                  e.stopPropagation();
                  run(async () => {
                    await del(`/customers/${r.customerId}/prices/${r.id}`);
                    qc.invalidateQueries();
                  }, 'Preço retirado');
                }}
              >
                ×
              </button>
            ),
          },
        ]}
      />
      {add && (
        <Modal
          title="Preço personalizado"
          onClose={() => setAdd(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy || !add.c || !add.p || (add.mode === 'PRICE' ? !add.price : !(Number(dec(add.discountPct)) > 0))}
              onClick={() =>
                run(async () => {
                  await post(`/customers/${add.c!.id}/prices`, {
                    productId: add.p!.id,
                    mode: add.mode,
                    price: add.mode === 'PRICE' ? dec(add.price) : undefined,
                    discountPct: add.discountPct ? dec(add.discountPct) : undefined,
                    startDate: add.from,
                    endDate: add.to || null,
                  });
                  qc.invalidateQueries();
                  setAdd(null);
                }, 'Preço guardado')
              }
            >
              Guardar
            </button>
          }
        >
          <div className="form-grid cols-4">
            <Field label="Cliente" className="span-2">
              <CustomerPicker value={add.c} onChange={(c) => setAdd({ ...add, c })} />
            </Field>
            <Field label="Artigo" className="span-2">
              <ProductPicker value={add.p} onChange={(p) => setAdd({ ...add, p, price: p ? String(Number((p as any).price ?? 0)) : add.price })} />
            </Field>
            <Field label="Condição">
              <select value={add.mode} onChange={(e) => setAdd({ ...add, mode: e.target.value as 'PRICE' | 'DISCOUNT' })}>
                <option value="PRICE">Preço fixo</option>
                <option value="DISCOUNT">Desc. 1 sobre o preço normal</option>
              </select>
            </Field>
            {add.mode === 'PRICE' ? (
              <Field label="Preço s/ IVA">
                <input inputMode="decimal" value={add.price} onChange={(e) => setAdd({ ...add, price: e.target.value })} />
              </Field>
            ) : (
              <Field label="PVP do artigo">
                <input readOnly disabled value={add.p ? eur((add.p as any).price) : ''} />
              </Field>
            )}
            <Field label={add.mode === 'PRICE' ? 'Desconto % (opcional)' : 'Desc. 1 %'}>
              <input inputMode="decimal" value={add.discountPct} onChange={(e) => setAdd({ ...add, discountPct: e.target.value })} />
            </Field>
            <Field label="Preço líquido">
              <input
                readOnly
                disabled
                value={add.p ? eur((add.mode === 'PRICE' ? Number(dec(add.price || '0')) : n((add.p as any).price)) * (1 - (Number(dec(add.discountPct || '0')) || 0) / 100)) : ''}
              />
            </Field>
            <Field label="Válido de">
              <input type="date" value={add.from} onChange={(e) => setAdd({ ...add, from: e.target.value })} />
            </Field>
            <Field label="Até">
              <input type="date" value={add.to} onChange={(e) => setAdd({ ...add, to: e.target.value })} />
            </Field>
            <p className="muted small span-2" style={{ alignSelf: 'center', margin: 0 }}>
              Sem data final, a condição fica sem validade. No fim do prazo o programa avisa e pergunta se quer prolongar.
            </p>
          </div>
        </Modal>
      )}
    </>
  );
}

// ───────────── Descontos e bonificações ─────────────

export function Discounts() {
  const nav = useNavigate();
  const p = usePeriod();
  const { data: d } = useFin('/commercial/discounts', { from: p.from, to: p.to });
  return (
    <>
      <PageHead title="🎟️ Descontos e bonificações" sub="Regras de desconto em vigor e o que foi concedido em descontos e ofertas (bonificações)" />
      {p.bar}
      {!d ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="Valor bruto vendido" value={d.totals.gross} />
            <Kpi label="Descontos concedidos" value={d.totals.discount} invert />
            <Kpi label="Ofertas (bonificações)" value={d.totals.offers} invert />
            <Kpi label="Peso no valor bruto" value={d.totals.pct} fmt={fmtPct} invert sub={`máximo sem aprovação: ${d.maxDiscountPct}%`} />
          </KpiGrid>
          <ChartGrid>
            <ChartCard
              title="Descontos por cliente"
              table={{
                rows: d.byCustomer,
                columns: [
                  { h: 'Cliente', r: (r: any) => r.label },
                  { h: 'Desconto', r: (r: any) => eur(r.discount), num: true },
                  { h: '%', r: (r: any) => pctTxt(r.pct), num: true },
                ],
              }}
            >
              <BarList
                items={d.byCustomer.map((r: any) => ({ id: r.id, label: r.label, value: r.discount + r.offers, sub: pctTxt(r.pct) }))}
                showDelta={false}
                onSelect={(i) => nav(`/clientes/${i.id}`)}
              />
            </ChartCard>
            <ChartCard
              title="Descontos por vendedor"
              table={{
                rows: d.bySalesperson,
                columns: [
                  { h: 'Vendedor', r: (r: any) => r.label },
                  { h: 'Desconto', r: (r: any) => eur(r.discount), num: true },
                  { h: '%', r: (r: any) => pctTxt(r.pct), num: true },
                ],
              }}
            >
              <BarList items={d.bySalesperson.map((r: any) => ({ id: r.label, label: r.label, value: r.discount + r.offers, sub: pctTxt(r.pct) }))} showDelta={false} />
            </ChartCard>
          </ChartGrid>
          <h3>Regras de desconto em vigor</h3>
          <DataTable
            rows={d.rules}
            empty="Sem regras de desconto."
            columns={[
              { h: 'Origem', r: (r: any) => <Badge color="blue" label={r.kind} /> },
              { h: 'Aplica-se a', r: (r: any) => r.label },
              { h: 'Âmbito', r: (r: any) => r.scope },
              { h: 'Desconto', r: (r: any) => pctTxt(r.pct), num: true },
            ]}
          />
          <h3>Clientes com descontos acima do máximo</h3>
          <DataTable
            rows={d.byCustomer.filter((r: any) => r.overMax > 0)}
            empty="Nenhuma linha acima do máximo no período."
            onRow={() => nav('/vendas/aprovacoes/descontos')}
            columns={[
              { h: 'Cliente', r: (r: any) => r.label },
              { h: 'Linhas acima do máximo', r: (r: any) => r.overMax, num: true },
              { h: 'Desconto total', r: (r: any) => eur(r.discount), num: true },
            ]}
          />
        </>
      )}
    </>
  );
}

// ───────────── Campanhas e promoções ─────────────

const PROMO_KIND: Record<string, string> = { PERCENT: 'Desconto %', PRICE: 'Preço especial', OFFER: 'Leve X ofereça Y' };

function PromotionForm({ initial, onClose }: { initial: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { groups } = useSalesRefs();
  const { data: families = [] } = useFamilies();
  const { data: brands = [] } = useQuery({ queryKey: ['brands'], queryFn: () => get<any[]>('/brands') });
  const [p, setP] = useState<any>(initial);
  const [prods, setProds] = useState<Array<{ id: string; label: string }>>(initial.productRefs ?? []);
  const set = (k: string, v: any) => setP((x: any) => ({ ...x, [k]: v }));
  const toggle = (k: string, v: string) => set(k, p[k].includes(v) ? p[k].filter((x: string) => x !== v) : [...p[k], v]);
  const save = () =>
    run(async () => {
      const body = {
        name: p.name,
        kind: p.kind,
        startDate: p.startDate,
        endDate: p.endDate,
        productIds: prods.map((x) => x.id),
        familyIds: p.familyIds,
        brandIds: p.brandIds,
        groupIds: p.groupIds,
        channels: p.channels,
        discountPct: dec(p.discountPct),
        price: p.kind === 'PRICE' ? dec(p.price) : undefined,
        buyQty: dec(p.buyQty),
        freeQty: dec(p.freeQty),
        budget: dec(p.budget),
        notes: p.notes ?? '',
        active: p.active,
      };
      if (p.id) await put(`/commercial/promotions/${p.id}`, body);
      else await post('/commercial/promotions', body);
      qc.invalidateQueries();
      onClose();
    }, 'Campanha guardada');
  return (
    <Modal
      wide
      title={p.id ? p.name : 'Nova campanha'}
      onClose={onClose}
      footer={
        <>
          {p.id && (
            <button
              className="btn danger"
              disabled={busy}
              onClick={() =>
                confirm('Apagar esta campanha?') &&
                run(async () => {
                  await del(`/commercial/promotions/${p.id}`);
                  qc.invalidateQueries();
                  onClose();
                }, 'Campanha apagada')
              }
            >
              Apagar
            </button>
          )}
          <button className="btn primary" disabled={busy || !p.name || !p.startDate || !p.endDate} onClick={save}>
            Guardar
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Campanha" className="span-2">
          <input value={p.name} placeholder="ex.: Verão rosés −10%" onChange={(e) => set('name', e.target.value)} />
        </Field>
        <Field label="Tipo">
          <select value={p.kind} onChange={(e) => set('kind', e.target.value)}>
            {Object.entries(PROMO_KIND).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Início">
          <input type="date" value={p.startDate} onChange={(e) => set('startDate', e.target.value)} />
        </Field>
        <Field label="Fim">
          <input type="date" value={p.endDate} onChange={(e) => set('endDate', e.target.value)} />
        </Field>
        {p.kind === 'PERCENT' && (
          <Field label="Desconto %">
            <input inputMode="decimal" value={p.discountPct} onChange={(e) => set('discountPct', e.target.value)} />
          </Field>
        )}
        {p.kind === 'PRICE' && (
          <Field label="Preço especial s/ IVA">
            <input inputMode="decimal" value={p.price ?? ''} onChange={(e) => set('price', e.target.value)} />
          </Field>
        )}
        {p.kind === 'OFFER' && (
          <>
            <Field label="Leve (qtd.)">
              <input inputMode="decimal" value={p.buyQty} onChange={(e) => set('buyQty', e.target.value)} />
            </Field>
            <Field label="Ofereça (qtd.)">
              <input inputMode="decimal" value={p.freeQty} onChange={(e) => set('freeQty', e.target.value)} />
            </Field>
          </>
        )}
        <Field label="Orçamento da campanha €">
          <input inputMode="decimal" value={p.budget} onChange={(e) => set('budget', e.target.value)} />
        </Field>
        <label className="field check">
          <input type="checkbox" checked={p.active} onChange={(e) => set('active', e.target.checked)} /> Ativa
        </label>
      </div>
      <h3 className="mt">Artigos abrangidos</h3>
      <div className="form-grid">
        <Field label="Artigos" className="span-2">
          <ProductPicker
            value={null}
            placeholder="Acrescentar artigo…"
            onChange={(x) => x && !prods.some((y) => y.id === x.id) && setProds([...prods, { id: x.id, label: `${x.code} · ${x.description}` }])}
          />
          <Chips items={prods} onRemove={(id) => setProds(prods.filter((x) => x.id !== id))} />
        </Field>
        <Field label="Famílias">
          <FamilySelect value="" empty="Acrescentar família…" showPath={false} onChange={(v) => v && !p.familyIds.includes(v) && set('familyIds', [...p.familyIds, v])} />
          <Chips items={p.familyIds.map((id: string) => ({ id, label: families.find((f) => f.id === id)?.name ?? '…' }))} onRemove={(id) => toggle('familyIds', id)} />
        </Field>
        <Field label="Marcas">
          <select value="" onChange={(e) => e.target.value && !p.brandIds.includes(e.target.value) && set('brandIds', [...p.brandIds, e.target.value])}>
            <option value="">Acrescentar marca…</option>
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <Chips items={p.brandIds.map((id: string) => ({ id, label: brands.find((b) => b.id === id)?.name ?? '…' }))} onRemove={(id) => toggle('brandIds', id)} />
        </Field>
      </div>
      <h3 className="mt">Clientes abrangidos (vazio = todos)</h3>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        {groups.map((g) => (
          <label key={g.id} className="chip" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={p.groupIds.includes(g.id)} onChange={() => toggle('groupIds', g.id)} /> {g.name}
          </label>
        ))}
        {CHANNELS.map(([k, l]) => (
          <label key={k} className="chip" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={p.channels.includes(k)} onChange={() => toggle('channels', k)} /> {l}
          </label>
        ))}
      </div>
    </Modal>
  );
}

export function Promotions() {
  const { can } = useAuth();
  const { data } = useFin<any[]>('/commercial/promotions');
  const [edit, setEdit] = useState<any | null>(null);
  if (!data) return <Loading />;
  const live = data.filter((p) => p.state === 'Em curso');
  const blank = () => ({
    name: '',
    kind: 'PERCENT',
    startDate: today(),
    endDate: today(),
    discountPct: '10',
    price: '',
    buyQty: '0',
    freeQty: '0',
    budget: '0',
    productIds: [],
    familyIds: [],
    brandIds: [],
    groupIds: [],
    channels: [],
    active: true,
  });
  return (
    <>
      <PageHead
        title="📣 Campanhas e promoções"
        sub="Descontos, preços especiais e ofertas por período, para artigos, famílias ou marcas e para grupos ou canais de clientes. Entram automaticamente nos documentos."
      >
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setEdit(blank())}>
            + Nova campanha
          </button>
        )}
      </PageHead>
      <KpiGrid>
        <Kpi label="Campanhas em curso" value={live.length} fmt={fmtInt} />
        <Kpi label="Vendas das campanhas em curso" value={live.reduce((a, p) => a + p.sales, 0)} />
        <Kpi label="Agendadas" value={data.filter((p) => p.state === 'Agendada').length} fmt={fmtInt} />
      </KpiGrid>
      <DataTable
        rows={data}
        empty="Sem campanhas."
        onRow={(p: any) =>
          can('MANAGER') &&
          setEdit({
            ...p,
            discountPct: String(n(p.discountPct)),
            price: p.price != null ? String(n(p.price)) : '',
            buyQty: String(n(p.buyQty)),
            freeQty: String(n(p.freeQty)),
            budget: String(n(p.budget)),
            productRefs: p.productRefs,
          })
        }
        columns={[
          { h: 'Campanha', r: (p: any) => <strong>{p.name}</strong> },
          { h: 'Tipo', r: (p: any) => PROMO_KIND[p.kind] },
          { h: 'Condição', r: (p: any) => (p.kind === 'PERCENT' ? `−${n(p.discountPct)}%` : p.kind === 'PRICE' ? eur(p.price) : `${n(p.buyQty)} + ${n(p.freeQty)}`) },
          { h: 'Período', r: (p: any) => `${dmy(p.startDate)} – ${dmy(p.endDate)}` },
          { h: 'Estado', r: (p: any) => <StateBadge s={p.state} /> },
          { h: 'Vendas', r: (p: any) => eur(p.sales), num: true },
          { h: 'Clientes', r: (p: any) => p.customers, num: true },
          {
            h: 'Efeito',
            r: (p: any) => (p.liftPct == null ? '—' : <span style={{ color: p.liftPct >= 0 ? '#2e7d32' : '#c62828' }}>{`${p.liftPct > 0 ? '+' : ''}${pctTxt(p.liftPct)}`}</span>),
            num: true,
          },
        ]}
      />
      <p className="muted small">Efeito: vendas por dia durante a campanha face ao mesmo número de dias antes de começar.</p>
      {edit && <PromotionForm initial={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

// ───────────── Contratos e rappel ─────────────

const KIND: Record<string, string> = { CONTRACT: 'Contrato', AGREEMENT: 'Acordo comercial', RAPPEL: 'Rappel' };

function ContractForm({ initial, onClose }: { initial: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data: brands = [] } = useQuery({ queryKey: ['brands'], queryFn: () => get<any[]>('/brands') });
  const { data: opts } = useQuery({ queryKey: ['an-options'], queryFn: () => get<any>('/analytics/options') });
  const [k, setK] = useState<any>(initial);
  const [cust, setCust] = useState<CustomerRef | null>(initial.customerId ? ({ id: initial.customerId, name: initial.customerName } as CustomerRef) : null);
  const set = (f: string, v: any) => setK((x: any) => ({ ...x, [f]: v }));
  const save = () =>
    run(async () => {
      const body = {
        customerId: cust!.id,
        reference: k.reference ?? '',
        title: k.title,
        kind: k.kind,
        startDate: k.startDate,
        endDate: k.endDate || null,
        paymentTermsDays: k.paymentTermsDays === '' || k.paymentTermsDays == null ? null : Number(k.paymentTermsDays),
        discountPct: dec(k.discountPct),
        minValue: dec(k.minValue),
        rappelTiers: k.rappelTiers.filter((t: any) => t.from !== '' && t.pct !== '').map((t: any) => ({ from: dec(t.from), pct: dec(t.pct) })),
        familyId: k.familyId || null,
        brandId: k.brandId || null,
        partnerId: k.partnerId || null,
        rappelMode: k.kind === 'RAPPEL' ? k.rappelMode || 'TIERS' : undefined,
        rappelPct: dec(k.rappelPct || '0'),
        rappelStep: dec(k.rappelStep || '0'),
        items:
          k.kind === 'RAPPEL'
            ? []
            : (k.items ?? []).filter((i: any) => i.productId && i.discountPct !== '').map((i: any) => ({ productId: i.productId, discountPct: dec(i.discountPct) })),
        rappelPaid: dec(k.rappelPaid),
        autoRenew: !!k.autoRenew,
        active: k.active,
        notes: k.notes ?? '',
      };
      if (k.id) await put(`/commercial/contracts/${k.id}`, body);
      else await post('/commercial/contracts', body);
      qc.invalidateQueries();
      onClose();
    }, 'Contrato guardado');
  return (
    <Modal
      wide
      title={k.id ? k.title : 'Novo contrato / acordo'}
      onClose={onClose}
      footer={
        <>
          {k.id && (
            <button
              className="btn danger"
              disabled={busy}
              onClick={() =>
                confirm('Apagar este contrato?') &&
                run(async () => {
                  await del(`/commercial/contracts/${k.id}`);
                  qc.invalidateQueries();
                  onClose();
                }, 'Contrato apagado')
              }
            >
              Apagar
            </button>
          )}
          <button className="btn primary" disabled={busy || !cust || !k.title || !k.startDate} onClick={save}>
            Guardar
          </button>
        </>
      }
    >
      <div className="form-grid cols-4">
        <Field label="Cliente" className="span-2">
          <CustomerPicker value={cust} onChange={setCust} />
        </Field>
        <Field label="Tipo">
          <select value={k.kind} onChange={(e) => set('kind', e.target.value)}>
            {Object.entries(KIND).map(([a, b]) => (
              <option key={a} value={a}>
                {b}
              </option>
            ))}
          </select>
        </Field>
        <Field label="N.º do acordo / referência">
          <input value={k.reference ?? ''} onChange={(e) => set('reference', e.target.value)} />
        </Field>
        <Field label="Título" className="span-2">
          <input value={k.title} onChange={(e) => set('title', e.target.value)} />
        </Field>
        <Field label="Início">
          <input type="date" value={k.startDate} onChange={(e) => set('startDate', e.target.value)} />
        </Field>
        <Field label="Fim">
          <input type="date" value={k.endDate ?? ''} onChange={(e) => set('endDate', e.target.value)} />
        </Field>
        <Field label="Parceiro">
          <RefSelect items={opts?.partners ?? []} value={k.partnerId} onChange={(v) => set('partnerId', v)} empty="Todos" />
        </Field>
        <Field label="Família">
          <FamilySelect value={k.familyId ?? ''} onChange={(v) => set('familyId', v)} empty="Todas" />
        </Field>
        <Field label="Marca">
          <RefSelect items={brands} value={k.brandId} onChange={(v) => set('brandId', v)} empty="Todas" />
        </Field>
        <Field label="Prazo de pagamento (dias)">
          <input type="number" value={k.paymentTermsDays ?? ''} onChange={(e) => set('paymentTermsDays', e.target.value)} />
        </Field>
        {k.kind !== 'RAPPEL' ? (
          <Field label="Desconto geral %">
            <input inputMode="decimal" value={k.discountPct} onChange={(e) => set('discountPct', e.target.value)} />
          </Field>
        ) : (
          <Field label="Rappel já pago €">
            <input inputMode="decimal" value={k.rappelPaid} onChange={(e) => set('rappelPaid', e.target.value)} />
          </Field>
        )}
        <Field label="Compromisso de compra €">
          <input inputMode="decimal" value={k.minValue} onChange={(e) => set('minValue', e.target.value)} />
        </Field>
        <div className="span-2 row" style={{ gap: 20, alignSelf: 'center', paddingTop: 18 }}>
          <label className="field check">
            <input type="checkbox" checked={!!k.autoRenew} onChange={(e) => set('autoRenew', e.target.checked)} /> Renovação automática
          </label>
          <label className="field check">
            <input type="checkbox" checked={k.active} onChange={(e) => set('active', e.target.checked)} /> Ativo
          </label>
        </div>
      </div>
      {k.kind === 'RAPPEL' && (
        <div className="form-grid cols-4 mt">
          <Field label="Tipo de rappel" className="span-2">
            <select value={k.rappelMode || 'TIERS'} onChange={(e) => set('rappelMode', e.target.value)}>
              <option value="PCT">x % sobre as vendas líquidas</option>
              <option value="STEP">x % por cada y € de vendas líquidas</option>
              <option value="TIERS">Escalões (a % sobe com as vendas)</option>
            </select>
          </Field>
          {k.rappelMode !== 'TIERS' && (
            <Field label="Rappel %">
              <input inputMode="decimal" value={k.rappelPct} onChange={(e) => set('rappelPct', e.target.value)} />
            </Field>
          )}
          {k.rappelMode === 'STEP' && (
            <Field label="Por cada (y €)">
              <input inputMode="decimal" value={k.rappelStep} onChange={(e) => set('rappelStep', e.target.value)} />
            </Field>
          )}
          {k.rappelMode !== 'TIERS' && <RappelExample k={k} />}
        </div>
      )}
      {k.kind !== 'RAPPEL' && (
        <ContractItems
          items={k.items ?? []}
          onChange={(v) => set('items', v)}
          filters={{ partnerId: k.partnerId || undefined, brandId: k.brandId || undefined, familyId: k.familyId || undefined }}
          partnerName={(opts?.partners ?? []).find((x: any) => x.id === k.partnerId)?.name}
        />
      )}
      {k.kind === 'RAPPEL' && (k.rappelMode || 'TIERS') === 'TIERS' && (
        <>
          <h3 className="mt">Escalões de rappel (sobre as vendas líquidas do período)</h3>
          {k.rappelTiers.map((t: any, i: number) => (
            <div key={i} className="row" style={{ gap: 8, marginBottom: 6 }}>
              <Field label="A partir de €">
                <input
                  inputMode="decimal"
                  value={t.from}
                  onChange={(e) =>
                    set(
                      'rappelTiers',
                      k.rappelTiers.map((x: any, j: number) => (j === i ? { ...x, from: e.target.value } : x)),
                    )
                  }
                />
              </Field>
              <Field label="Rappel %">
                <input
                  inputMode="decimal"
                  value={t.pct}
                  onChange={(e) =>
                    set(
                      'rappelTiers',
                      k.rappelTiers.map((x: any, j: number) => (j === i ? { ...x, pct: e.target.value } : x)),
                    )
                  }
                />
              </Field>
              <button
                className="btn small danger"
                style={{ alignSelf: 'flex-end' }}
                onClick={() =>
                  set(
                    'rappelTiers',
                    k.rappelTiers.filter((_: any, j: number) => j !== i),
                  )
                }
              >
                ×
              </button>
            </div>
          ))}
          <button className="btn small" onClick={() => set('rappelTiers', [...k.rappelTiers, { from: '', pct: '' }])}>
            + Escalão
          </button>
        </>
      )}
      <Field label="Notas" className="mt">
        <textarea value={k.notes ?? ''} onChange={(e) => set('notes', e.target.value)} />
      </Field>
    </Modal>
  );
}

/** Condições ao artigo: Desc. 1 acordado para artigos concretos (entra nos documentos e identifica o acordo nas reposições) */
function ContractItems({
  items,
  onChange,
  filters,
  partnerName,
}: {
  items: any[];
  onChange: (v: any[]) => void;
  filters: { partnerId?: string; brandId?: string; familyId?: string };
  partnerName?: string;
}) {
  const [p, setP] = useState<ProductRef | null>(null);
  const [d, setD] = useState('');
  return (
    <>
      <h3 className="mt">Condições ao artigo (Desc. 1)</h3>
      {items.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Artigo</th>
                <th className="num">PVP</th>
                <th className="num">Desc. 1 %</th>
                <th className="num">Preço líquido</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((i, j) => (
                <tr key={i.productId}>
                  <td>
                    {i.code} · {i.description}
                  </td>
                  <td className="num">{eur(i.price)}</td>
                  <td className="num">
                    <input
                      inputMode="decimal"
                      style={{ width: 90, textAlign: 'right' }}
                      value={i.discountPct}
                      onChange={(e) => onChange(items.map((x, k) => (k === j ? { ...x, discountPct: e.target.value } : x)))}
                    />
                  </td>
                  <td className="num">{eur(n(i.price) * (1 - (Number(dec(i.discountPct || '0')) || 0) / 100))}</td>
                  <td>
                    <button className="btn small danger" onClick={() => onChange(items.filter((_, k) => k !== j))}>
                      ×
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="row" style={{ gap: 8, marginTop: 6, alignItems: 'flex-end' }}>
        <div className="grow">
          <ProductPicker key={JSON.stringify(filters)} value={p} onChange={setP} filters={filters} placeholder={partnerName ? `Artigo de ${partnerName}` : 'Artigo'} />
        </div>
        <input inputMode="decimal" style={{ width: 110 }} placeholder="Desc. 1 %" value={d} onChange={(e) => setD(e.target.value)} />
        <button
          className="btn small"
          disabled={!p || !(Number(dec(d || '0')) > 0) || items.some((i) => i.productId === p?.id)}
          onClick={() => {
            onChange([...items, { productId: p!.id, code: p!.code, description: p!.description, price: n((p as any).price), discountPct: d }]);
            setP(null);
            setD('');
          }}
        >
          + Artigo
        </button>
      </div>
    </>
  );
}

/** Exemplo do cálculo com 25.000 € de vendas líquidas */
function RappelExample({ k }: { k: any }) {
  const pct = Number(dec(k.rappelPct || '0')) || 0;
  const step = Number(dec(k.rappelStep || '0')) || 0;
  const v = 25000;
  const who = k.partnerId ? ' do parceiro' : '';
  const blocks = step > 0 ? Math.floor(v / step) : 0;
  return (
    <p className="muted small span-full" style={{ margin: 0 }}>
      {k.rappelMode === 'PCT'
        ? `Ex.: com ${eur(v)} de vendas líquidas${who}, o rappel é ${eur((v * pct) / 100)}.`
        : `Ex.: com ${eur(v)} de vendas líquidas${who}, contam ${blocks} blocos completos de ${eur(step)}: rappel de ${eur((blocks * step * pct) / 100)}.`}
    </p>
  );
}

const blankContract = (kind = 'AGREEMENT') => ({
  kind,
  title: '',
  reference: '',
  startDate: `${today().slice(0, 4)}-01-01`,
  endDate: `${today().slice(0, 4)}-12-31`,
  discountPct: '0',
  minValue: '0',
  rappelPaid: '0',
  rappelTiers: kind === 'RAPPEL' ? [{ from: '10000', pct: '1' }] : [],
  rappelMode: 'PCT',
  rappelPct: '0',
  rappelStep: '0',
  partnerId: '',
  items: [],
  paymentTermsDays: '',
  familyId: '',
  brandId: '',
  active: true,
});
const toForm = (k: any) => ({
  ...k,
  discountPct: String(n(k.discountPct)),
  minValue: String(k.minValue),
  rappelPaid: String(k.rappelPaid),
  rappelPct: String(k.rappelPct ?? 0),
  rappelStep: String(k.rappelStep ?? 0),
  items: (k.items ?? []).map((i: any) => ({ ...i, discountPct: String(n(i.discountPct)) })),
  rappelTiers: (k.rappelTiers ?? []).map((t: any) => ({ from: String(n(t.from)), pct: String(n(t.pct)) })),
  paymentTermsDays: k.paymentTermsDays ?? '',
});

export function SalesContracts() {
  const { can } = useAuth();
  const { data } = useFin<any[]>('/commercial/contracts');
  const [edit, setEdit] = useState<any | null>(null);
  if (!data) return <Loading />;
  return (
    <>
      <PageHead
        title="📜 Contratos comerciais"
        sub="Contratos e acordos com clientes: desconto, prazo e compromisso de compra. O desconto entra automaticamente nos documentos enquanto o contrato estiver em vigor."
      >
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setEdit(blankContract())}>
            + Novo contrato
          </button>
        )}
      </PageHead>
      <KpiGrid>
        <Kpi label="Em vigor" value={data.filter((k) => k.state === 'Em vigor' || k.state === 'A terminar').length} fmt={fmtInt} />
        <Kpi label="A terminar" value={data.filter((k) => k.state === 'A terminar').length} fmt={fmtInt} tone="warn" />
        <Kpi label="Compromissos de compra" value={data.reduce((a, k) => a + k.minValue, 0)} />
      </KpiGrid>
      <DataTable
        rows={data}
        empty="Sem contratos."
        onRow={(k: any) => can('MANAGER') && setEdit(toForm(k))}
        columns={[
          { h: 'Cliente', r: (k: any) => <strong>{k.customerName}</strong> },
          { h: 'Contrato', r: (k: any) => k.title },
          { h: 'Tipo', r: (k: any) => KIND[k.kind] },
          { h: 'Âmbito', r: (k: any) => (k.items?.length ? `${k.scope} · ${k.items.length} artigo(s) com Desc. 1` : k.scope) },
          { h: 'Período', r: (k: any) => `${dmy(k.startDate)} – ${k.endDate ? dmy(k.endDate) : '…'}` },
          { h: 'Estado', r: (k: any) => <StateBadge s={k.state} /> },
          { h: 'Desc.', r: (k: any) => (n(k.discountPct) ? pctTxt(n(k.discountPct)) : '—'), num: true },
          { h: 'Vendas', r: (k: any) => eur(k.sales), num: true },
          { h: 'Compromisso', r: (k: any) => (k.minValue ? `${eur(k.minValue)} (${pctTxt(k.progressPct, 0)})` : '—'), num: true },
        ]}
      />
      {edit && <ContractForm initial={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

export function CustomerRappel() {
  const { can } = useAuth();
  const { data } = useFin<any[]>('/commercial/rappel');
  const [edit, setEdit] = useState<any | null>(null);
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title="🎁 Rappel de clientes" sub="Rappel a pagar aos clientes conforme as vendas do período: escalão atingido, quanto falta para o seguinte e a previsão de fecho">
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setEdit(blankContract('RAPPEL'))}>
            + Novo rappel
          </button>
        )}
      </PageHead>
      <KpiGrid>
        <Kpi label="Rappel acumulado" value={data.reduce((a, k) => a + k.due, 0)} invert />
        <Kpi label="Já pago" value={data.reduce((a, k) => a + k.rappelPaid, 0)} />
        <Kpi label="Por pagar" value={data.reduce((a, k) => a + k.balance, 0)} invert />
        <Kpi label="Previsão no fim do período" value={data.reduce((a, k) => a + k.projectedDue, 0)} invert />
      </KpiGrid>
      <DataTable
        rows={data}
        empty="Sem acordos de rappel."
        onRow={(k: any) => can('MANAGER') && setEdit(toForm(k))}
        columns={[
          { h: 'Cliente', r: (k: any) => <strong>{k.customerName}</strong> },
          { h: 'Acordo', r: (k: any) => k.title },
          { h: 'Parceiro', r: (k: any) => k.partnerName ?? 'Todos' },
          { h: 'Condição', r: (k: any) => k.rule },
          { h: 'Período', r: (k: any) => `${dmy(k.startDate)} – ${k.endDate ? dmy(k.endDate) : '…'}` },
          { h: 'Estado', r: (k: any) => <StateBadge s={k.state} /> },
          { h: 'Vendas líquidas', r: (k: any) => eur(k.sales), num: true },
          { h: '%', r: (k: any) => (k.tierPct ? `${k.tierPct}%` : '—'), num: true },
          { h: 'Rappel', r: (k: any) => eur(k.due), num: true },
          { h: 'Por pagar', r: (k: any) => <strong>{eur(k.balance)}</strong>, num: true },
          {
            h: 'Próximo escalão',
            r: (k: any) =>
              k.rappelMode === 'PCT'
                ? '—'
                : k.nextTier
                  ? k.rappelMode === 'STEP'
                    ? `faltam ${eur(k.nextTier.missing)} para o próximo bloco`
                    : `faltam ${eur(k.nextTier.missing)} para ${k.nextTier.pct}%`
                  : 'máximo atingido',
          },
          { h: 'Vendas previstas', r: (k: any) => eur(k.projected), num: true },
        ]}
      />
      {edit && <ContractForm initial={edit} onClose={() => setEdit(null)} />}
    </>
  );
}
