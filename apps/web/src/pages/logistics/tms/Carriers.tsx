import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { fmtEur, Kpi, KpiGrid } from '../../../components/charts';
import { DataTable, Field, Loading, Modal, PageHead, useAction } from '../../../components/ui';
import { del, post, put } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { eur, today } from '../../../lib/format';
import { usePeriod } from '../../finance/common';
import { Bar } from '../common';
import { CarrierSelect, dd, kgf, n1, Section, TARIFF_BASIS, TSt, useCarriers, useTms, useTmsRefresh, useZones } from './common';

/** Ficha de transportadores (resumo + ligação à ficha completa) */
export function CarriersList() {
  const nav = useNavigate();
  const cs = useCarriers();
  const { data: ev } = useTms<any[]>('/tms/carriers/evaluation');
  const { data: tariffs } = useTms<any[]>('/tms/carriers/tariffs');
  return (
    <>
      <PageHead title="🤝 Transportadores" sub="Transportadores e operadores logísticos externos, com tarifários, avaliação e serviço">
        <button className="btn primary" onClick={() => nav('/logistica/operador')}>
          Ficha completa / novo
        </button>
      </PageHead>
      <DataTable
        rows={cs}
        exportTitle="Transportadores"
        empty="Sem transportadores. Crie-os em «Ficha completa / novo»."
        columns={[
          { h: 'Nome', r: (c: any) => <strong>{c.name}</strong> },
          { h: 'NIF', r: (c: any) => c.taxId ?? '' },
          { h: 'Contacto', r: (c: any) => [c.phone, c.email].filter(Boolean).join(' · ') },
          { h: 'Tarifários', r: (c: any) => (tariffs ?? []).filter((t) => t.carrierId === c.id).length, num: true },
          { h: 'Ordens 90 d', r: (c: any) => ev?.find((e) => e.id === c.id)?.orders ?? 0, num: true },
          { h: 'Pontualidade', r: (c: any) => (ev?.find((e) => e.id === c.id)?.onTimePct != null ? `${n1(ev.find((e) => e.id === c.id).onTimePct)}%` : '—'), num: true },
          { h: 'Nota', r: (c: any) => ev?.find((e) => e.id === c.id)?.grade ?? '—' },
        ]}
      />
    </>
  );
}

/** Contratos e tarifas (de transportadores e da frota própria — portes a clientes) */
export function Tariffs() {
  const { can } = useAuth();
  const zones = useZones();
  const cs = useCarriers();
  const { data } = useTms<any[]>('/tms/carriers/tariffs');
  const [edit, setEdit] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  const set = (k: string) => (e: any) => setEdit({ ...edit, [k]: e.target.value });
  const save = () =>
    run(async () => {
      const s = (x: any) => (x === '' || x == null ? undefined : String(x).replace(',', '.'));
      const b = {
        carrierId: edit.carrierId || null,
        name: edit.name,
        zoneId: edit.zoneId || null,
        basis: edit.basis,
        minQty: s(edit.minQty),
        maxQty: s(edit.maxQty),
        price: s(edit.price) ?? '0',
        fixed: s(edit.fixed),
        minCharge: s(edit.minCharge),
        fuelPct: s(edit.fuelPct),
        transitDays: Number(edit.transitDays) || 0,
        validFrom: edit.validFrom || null,
        validTo: edit.validTo || null,
        contractRef: edit.contractRef ?? '',
        slaPct: s(edit.slaPct),
        paymentDays: Number(edit.paymentDays) || 0,
        active: edit.active !== false,
      };
      await (edit.id ? put(`/tms/carriers/tariffs/${edit.id}`, b) : post('/tms/carriers/tariffs', b));
      setEdit(null);
      refresh();
    }, 'Tarifa guardada');
  return (
    <>
      <PageHead
        title="📑 Contratos e tarifas"
        sub="Tarifas por kg, palete, volume, entrega, viagem ou km, por zona, com mínimo, sobretaxa de combustível, prazo e SLA. Sem transportador = portes da frota própria cobrados aos clientes."
      >
        {can('MANAGER') && (
          <button
            className="btn primary"
            onClick={() =>
              setEdit({
                carrierId: '',
                name: '',
                zoneId: '',
                basis: 'KG',
                price: '',
                minCharge: '',
                fixed: '',
                fuelPct: '',
                transitDays: 1,
                paymentDays: 30,
                active: true,
                validFrom: today(),
              })
            }
          >
            + Tarifa
          </button>
        )}
      </PageHead>
      <DataTable
        rows={data}
        exportTitle="Tarifas de transporte"
        empty="Sem tarifas."
        onRow={can('MANAGER') ? (t: any) => setEdit({ ...t, carrierId: t.carrierId ?? '', zoneId: t.zoneId ?? '' }) : undefined}
        columns={[
          { h: 'Transportador', r: (t: any) => t.carrierName ?? <em>Frota própria (portes)</em> },
          { h: 'Tarifa', r: (t: any) => <strong>{t.name}</strong> },
          { h: 'Zona', r: (t: any) => t.zoneName ?? 'Todas' },
          { h: 'Base', r: (t: any) => TARIFF_BASIS[t.basis] ?? t.basis },
          { h: 'Escalão', r: (t: any) => (t.minQty || t.maxQty ? `${t.minQty}–${t.maxQty || '∞'}` : '—') },
          { h: 'Preço', r: (t: any) => eur(t.price), num: true },
          { h: 'Fixo', r: (t: any) => eur(t.fixed), num: true },
          { h: 'Mínimo', r: (t: any) => eur(t.minCharge), num: true },
          { h: 'Combust.', r: (t: any) => (t.fuelPct ? `${n1(t.fuelPct)}%` : '—'), num: true },
          { h: 'Prazo', r: (t: any) => `${t.transitDays} d`, num: true },
          { h: 'Validade', r: (t: any) => `${dd(t.validFrom)} → ${dd(t.validTo)}` },
          { h: 'Contrato', r: (t: any) => t.contractRef || '—' },
          { h: 'Ativa', r: (t: any) => (t.active ? '✓' : '—') },
        ]}
      />
      {edit && (
        <Modal
          wide
          title={edit.id ? edit.name : 'Nova tarifa'}
          onClose={() => setEdit(null)}
          footer={
            <>
              {edit.id && (
                <button
                  className="btn danger"
                  disabled={busy}
                  onClick={() => confirm('Apagar esta tarifa?') && run(async () => (await del(`/tms/carriers/tariffs/${edit.id}`), setEdit(null), refresh()), 'Tarifa apagada')}
                >
                  Apagar
                </button>
              )}
              <button className="btn primary" disabled={busy || !edit.name || edit.price === ''} onClick={save}>
                Guardar
              </button>
            </>
          }
        >
          <div className="form-grid">
            <Field label="Transportador">
              <select value={edit.carrierId} onChange={set('carrierId')}>
                <option value="">Frota própria (portes a clientes)</option>
                {cs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Nome">
              <input value={edit.name} onChange={set('name')} />
            </Field>
            <Field label="Zona">
              <select value={edit.zoneId} onChange={set('zoneId')}>
                <option value="">Todas</option>
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Base de cálculo">
              <select value={edit.basis} onChange={set('basis')}>
                {Object.entries(TARIFF_BASIS).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Escalão de (qtd.)">
              <input value={edit.minQty ?? ''} onChange={set('minQty')} inputMode="decimal" />
            </Field>
            <Field label="até (0 = sem limite)">
              <input value={edit.maxQty ?? ''} onChange={set('maxQty')} inputMode="decimal" />
            </Field>
            <Field label="Preço unitário (€)">
              <input value={edit.price ?? ''} onChange={set('price')} inputMode="decimal" />
            </Field>
            <Field label="Valor fixo (€)">
              <input value={edit.fixed ?? ''} onChange={set('fixed')} inputMode="decimal" />
            </Field>
            <Field label="Mínimo a cobrar (€)">
              <input value={edit.minCharge ?? ''} onChange={set('minCharge')} inputMode="decimal" />
            </Field>
            <Field label="Sobretaxa combustível (%)">
              <input value={edit.fuelPct ?? ''} onChange={set('fuelPct')} inputMode="decimal" />
            </Field>
            <Field label="Prazo (dias)">
              <input type="number" min={0} value={edit.transitDays ?? 0} onChange={set('transitDays')} />
            </Field>
            <Field label="Pagamento (dias)">
              <input type="number" min={0} value={edit.paymentDays ?? 0} onChange={set('paymentDays')} />
            </Field>
            <Field label="SLA de pontualidade (%)">
              <input value={edit.slaPct ?? ''} onChange={set('slaPct')} inputMode="decimal" />
            </Field>
            <Field label="Referência do contrato">
              <input value={edit.contractRef ?? ''} onChange={set('contractRef')} />
            </Field>
            <Field label="Válida de">
              <input type="date" value={edit.validFrom ?? ''} onChange={set('validFrom')} />
            </Field>
            <Field label="até">
              <input type="date" value={edit.validTo ?? ''} onChange={set('validTo')} />
            </Field>
            <label className="check">
              <input type="checkbox" checked={edit.active !== false} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Ativa
            </label>
          </div>
        </Modal>
      )}
    </>
  );
}

/** Pedidos de cotação a transportadores */
export function Quotes() {
  const cs = useCarriers();
  const { data } = useTms<any[]>('/tms/carriers/quotes');
  const [edit, setEdit] = useState<any>(null);
  const [resp, setResp] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  return (
    <>
      <PageHead title="📨 Pedidos de cotação" sub="Peça preço a vários transportadores, registe as respostas e adjudique a melhor">
        <button className="btn primary" onClick={() => setEdit({ description: '', weightKg: '', pallets: 0, origin: '', destination: '', neededBy: '' })}>
          + Pedido
        </button>
      </PageHead>
      <DataTable
        rows={data}
        exportTitle="Pedidos de cotação"
        empty="Sem pedidos de cotação."
        onRow={(q: any) => setResp({ ...q, responses: q.responses?.length ? q.responses : cs.map((c) => ({ carrierId: c.id, price: '', transitDays: 1, notes: '' })) })}
        columns={[
          { h: 'Nº', r: (q: any) => <strong>{q.number}</strong> },
          { h: 'Data', r: (q: any) => dd(q.date) },
          { h: 'Estado', r: (q: any) => <TSt s={q.status} /> },
          { h: 'Descrição', r: (q: any) => q.description },
          { h: 'Percurso', r: (q: any) => `${q.origin} → ${q.destination}` },
          { h: 'Peso', r: (q: any) => kgf(Number(q.weight_kg)), num: true },
          { h: 'Respostas', r: (q: any) => q.responses?.filter((r: any) => r.price).length ?? 0, num: true },
          {
            h: 'Melhor',
            r: (q: any) => {
              const p = (q.responses ?? []).filter((r: any) => r.price).map((r: any) => Number(r.price));
              return p.length ? eur(Math.min(...p)) : '—';
            },
            num: true,
          },
          { h: 'Adjudicado a', r: (q: any) => q.chosenName ?? '—' },
        ]}
      />
      {edit && (
        <Modal
          title="Novo pedido de cotação"
          onClose={() => setEdit(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy || !edit.description}
              onClick={() =>
                run(async () => {
                  await post('/tms/carriers/quotes', { ...edit, weightKg: edit.weightKg || undefined, pallets: Number(edit.pallets) || 0, neededBy: edit.neededBy || null });
                  setEdit(null);
                  refresh();
                }, 'Pedido criado')
              }
            >
              Criar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Descrição" className="span-2">
              <input value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} placeholder="Ex.: 4 paletes Lisboa → Porto" />
            </Field>
            <Field label="Origem">
              <input value={edit.origin} onChange={(e) => setEdit({ ...edit, origin: e.target.value })} />
            </Field>
            <Field label="Destino">
              <input value={edit.destination} onChange={(e) => setEdit({ ...edit, destination: e.target.value })} />
            </Field>
            <Field label="Peso (kg)">
              <input value={edit.weightKg} onChange={(e) => setEdit({ ...edit, weightKg: e.target.value })} inputMode="decimal" />
            </Field>
            <Field label="Paletes">
              <input type="number" min={0} value={edit.pallets} onChange={(e) => setEdit({ ...edit, pallets: e.target.value })} />
            </Field>
            <Field label="Necessário até">
              <input type="date" value={edit.neededBy} onChange={(e) => setEdit({ ...edit, neededBy: e.target.value })} />
            </Field>
          </div>
        </Modal>
      )}
      {resp && (
        <Modal
          wide
          title={`Cotação ${resp.number} · ${resp.description}`}
          onClose={() => setResp(null)}
          footer={
            resp.status === 'ABERTO' && (
              <button
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await put(`/tms/carriers/quotes/${resp.id}/responses`, {
                      responses: resp.responses
                        .filter((r: any) => r.price !== '' && r.price != null)
                        .map((r: any) => ({ carrierId: r.carrierId, price: String(r.price).replace(',', '.'), transitDays: Number(r.transitDays) || 0, notes: r.notes ?? '' })),
                    });
                    refresh();
                  }, 'Respostas guardadas')
                }
              >
                Guardar respostas
              </button>
            )
          }
        >
          <DataTable
            rows={resp.responses.map((r: any, i: number) => ({ ...r, id: String(i) }))}
            noExport
            columns={[
              { h: 'Transportador', r: (r: any) => cs.find((c) => c.id === r.carrierId)?.name ?? '—' },
              {
                h: 'Preço (€)',
                r: (r: any) => (
                  <input
                    disabled={resp.status !== 'ABERTO'}
                    value={r.price ?? ''}
                    inputMode="decimal"
                    style={{ width: 90 }}
                    onChange={(e) => setResp({ ...resp, responses: resp.responses.map((x: any, j: number) => (j === Number(r.id) ? { ...x, price: e.target.value } : x)) })}
                  />
                ),
              },
              {
                h: 'Prazo (d)',
                r: (r: any) => (
                  <input
                    disabled={resp.status !== 'ABERTO'}
                    type="number"
                    value={r.transitDays ?? 1}
                    style={{ width: 60 }}
                    onChange={(e) => setResp({ ...resp, responses: resp.responses.map((x: any, j: number) => (j === Number(r.id) ? { ...x, transitDays: e.target.value } : x)) })}
                  />
                ),
              },
              {
                h: 'Notas',
                r: (r: any) => (
                  <input
                    disabled={resp.status !== 'ABERTO'}
                    value={r.notes ?? ''}
                    onChange={(e) => setResp({ ...resp, responses: resp.responses.map((x: any, j: number) => (j === Number(r.id) ? { ...x, notes: e.target.value } : x)) })}
                  />
                ),
              },
              {
                h: '',
                r: (r: any) =>
                  resp.status === 'ABERTO' && r.price ? (
                    <button
                      className="btn small primary"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          await post(`/tms/carriers/quotes/${resp.id}/award`, { carrierId: r.carrierId });
                          setResp(null);
                          refresh();
                        }, 'Adjudicado')
                      }
                    >
                      Adjudicar
                    </button>
                  ) : resp.chosen_carrier_id === r.carrierId ? (
                    <span className="badge green">Adjudicado</span>
                  ) : null,
              },
            ]}
          />
          <p className="muted small">Guarde as respostas antes de adjudicar.</p>
        </Modal>
      )}
    </>
  );
}

/** Comparação de transportadores para um envio */
export function CompareCarriers() {
  const zones = useZones();
  const [f, setF] = useState({ kg: '300', pallets: '1', km: '', zoneId: '' });
  const { data } = useTms('/tms/carriers/compare', { kg: f.kg, pallets: f.pallets, km: f.km || undefined, zoneId: f.zoneId || undefined });
  return (
    <>
      <PageHead title="⚖️ Comparação de transportadores" sub="Preço de cada transportador pelo seu tarifário, prazo e pontualidade histórica, face à estimativa da frota própria" />
      <Bar>
        <Field label="Peso (kg)">
          <input value={f.kg} onChange={(e) => setF({ ...f, kg: e.target.value })} inputMode="decimal" style={{ width: 90 }} />
        </Field>
        <Field label="Paletes">
          <input value={f.pallets} onChange={(e) => setF({ ...f, pallets: e.target.value })} inputMode="numeric" style={{ width: 70 }} />
        </Field>
        <Field label="Km (opcional)">
          <input value={f.km} onChange={(e) => setF({ ...f, km: e.target.value })} inputMode="decimal" style={{ width: 90 }} />
        </Field>
        <Field label="Zona">
          <select value={f.zoneId} onChange={(e) => setF({ ...f, zoneId: e.target.value })}>
            <option value="">—</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </select>
        </Field>
      </Bar>
      {!data ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="Frota própria (estimativa)" value={data.ownFleetEstimate} fmt={fmtEur} />
            <Kpi label="Melhor oferta" value={data.offers[0]?.price ?? null} fmt={fmtEur} sub={data.offers[0]?.name} />
          </KpiGrid>
          <DataTable
            rows={data.offers.map((o: any) => ({ ...o, id: o.carrierId }))}
            noExport
            empty="Nenhum transportador tem tarifa para este envio."
            columns={[
              { h: 'Transportador', r: (o: any) => <strong>{o.name}</strong> },
              { h: 'Tarifa', r: (o: any) => o.tariff },
              { h: 'Preço', r: (o: any) => eur(o.price), num: true },
              { h: 'Prazo', r: (o: any) => `${o.transitDays} d`, num: true },
              { h: 'Pontualidade', r: (o: any) => (o.onTimePct != null ? `${n1(o.onTimePct)}%` : '—'), num: true },
              { h: 'Pontuação', r: (o: any) => (o.score != null ? n1(o.score) : '—'), num: true },
              { h: 'vs frota', r: (o: any) => <span className={o.price > data.ownFleetEstimate ? 'neg' : 'pos'}>{eur(o.price - data.ownFleetEstimate)}</span>, num: true },
            ]}
          />
        </>
      )}
    </>
  );
}

/** Subcontratação de ordens a transportadores */
export function Subcontract() {
  const { data: pend } = useTms<any[]>('/tms/orders', { status: 'PENDENTE,PLANEADA' });
  const { data: subs } = useTms<any[]>('/tms/carriers/subcontracted');
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [f, setF] = useState({ carrierId: '', cost: '', trackingNumber: '' });
  const ids = Object.keys(sel).filter((k) => sel[k]);
  const { data: cmp } = useTms('/tms/carriers/compare', { orderIds: ids.join(',') }, ids.length > 0);
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  return (
    <>
      <PageHead title="🤝 Subcontratação" sub="Passe ordens a um transportador externo. O custo vem do tarifário (ou indique-o) e entra na conferência da fatura." />
      <Section title="1. Escolha as ordens">
        <DataTable
          rows={pend}
          noExport
          empty="Sem ordens pendentes."
          onRow={(o: any) => setSel({ ...sel, [o.id]: !sel[o.id] })}
          columns={[
            { h: '', r: (o: any) => <input type="checkbox" checked={!!sel[o.id]} readOnly />, w: 30 },
            { h: 'Nº', r: (o: any) => <strong>{o.number}</strong> },
            { h: 'Data', r: (o: any) => dd(o.date) },
            { h: 'Destino', r: (o: any) => `${o.destName} · ${o.destCity}` },
            { h: 'Zona', r: (o: any) => o.zoneCode ?? '—' },
            { h: 'Peso', r: (o: any) => kgf(o.weightKg), num: true },
            { h: 'Pal.', r: (o: any) => o.pallets, num: true },
          ]}
        />
      </Section>
      {ids.length > 0 && (
        <Section title={`2. Transportador para ${ids.length} ordem(ns)`}>
          {cmp && (
            <p className="muted">
              {cmp.offers.length ? cmp.offers.map((o: any) => `${o.name}: ${eur(o.price)}`).join(' · ') : 'Nenhum tarifário se aplica.'} · Frota própria ≈{' '}
              {eur(cmp.ownFleetEstimate)}
            </p>
          )}
          <Bar>
            <CarrierSelect value={f.carrierId} onChange={(v) => setF({ ...f, carrierId: v, cost: String(cmp?.offers.find((o: any) => o.carrierId === v)?.price ?? '') })} />
            <Field label="Custo (€)">
              <input value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} inputMode="decimal" style={{ width: 90 }} />
            </Field>
            <Field label="Nº de seguimento">
              <input value={f.trackingNumber} onChange={(e) => setF({ ...f, trackingNumber: e.target.value })} />
            </Field>
            <button
              className="btn primary"
              disabled={busy || !f.carrierId}
              style={{ alignSelf: 'flex-end' }}
              onClick={() =>
                run(async () => {
                  await post('/tms/carriers/subcontract', {
                    orderIds: ids,
                    carrierId: f.carrierId,
                    cost: f.cost ? f.cost.replace(',', '.') : undefined,
                    trackingNumber: f.trackingNumber || undefined,
                  });
                  setSel({});
                  setF({ carrierId: '', cost: '', trackingNumber: '' });
                  refresh();
                }, 'Ordens subcontratadas')
              }
            >
              Subcontratar
            </button>
          </Bar>
        </Section>
      )}
      <Section title="Subcontratadas">
        <DataTable
          rows={subs}
          exportTitle="Ordens subcontratadas"
          empty="Sem ordens subcontratadas."
          columns={[
            { h: 'Nº', r: (o: any) => <strong>{o.number}</strong> },
            { h: 'Data', r: (o: any) => dd(o.date) },
            { h: 'Estado', r: (o: any) => <TSt s={o.status} /> },
            { h: 'Destino', r: (o: any) => `${o.destName} · ${o.destCity}` },
            { h: 'Transportador', r: (o: any) => o.carrierName },
            {
              h: 'Seguimento',
              r: (o: any) =>
                o.trackingUrl ? (
                  <a href={o.trackingUrl} target="_blank" rel="noreferrer">
                    {o.trackingNumber || 'abrir'}
                  </a>
                ) : (
                  o.trackingNumber || '—'
                ),
            },
            { h: 'Peso', r: (o: any) => kgf(o.weightKg), num: true },
            { h: 'Custo', r: (o: any) => eur(o.carrierCost), num: true },
            { h: 'Entregue', r: (o: any) => dd(o.deliveredAt) },
          ]}
        />
      </Section>
    </>
  );
}

/** Avaliação de transportadores */
export function CarrierEvaluation() {
  const { from, to, bar } = usePeriod(new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10));
  const { data } = useTms<any[]>('/tms/carriers/evaluation', { from, to });
  return (
    <>
      <PageHead title="⭐ Avaliação de transportadores" sub="Pontualidade, falhas, danos e custo por kg de cada transportador, com nota de A a D" />
      {bar}
      <DataTable
        rows={data}
        exportTitle="Avaliação de transportadores"
        columns={[
          { h: 'Transportador', r: (c: any) => <strong>{c.name}</strong> },
          { h: 'Nota', r: (c: any) => <span className={`badge ${{ A: 'green', B: 'blue', C: 'orange', D: 'red' }[c.grade as string] ?? ''}`}>{c.grade}</span> },
          { h: 'Pontuação', r: (c: any) => (c.score != null ? n1(c.score) : '—'), num: true },
          { h: 'Ordens', r: (c: any) => c.orders, num: true },
          { h: 'Entregues', r: (c: any) => c.delivered, num: true },
          { h: 'A tempo', r: (c: any) => (c.onTimePct != null ? `${n1(c.onTimePct)}%` : '—'), num: true },
          { h: 'Falhas', r: (c: any) => (c.failPct != null ? `${n1(c.failPct)}%` : '—'), num: true },
          { h: 'Danos', r: (c: any) => (c.damagePct != null ? `${n1(c.damagePct)}%` : '—'), num: true },
          { h: 'Custo', r: (c: any) => eur(c.cost), num: true },
          { h: '€/kg', r: (c: any) => (c.costPerKg != null ? c.costPerKg.toLocaleString('pt-PT', { maximumFractionDigits: 3 }) : '—'), num: true },
        ]}
      />
    </>
  );
}

/** Conferência de faturas de transporte */
export function CarrierInvoices() {
  const nav = useNavigate();
  const { data } = useTms<any[]>('/tms/carriers/invoices');
  const [edit, setEdit] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  return (
    <>
      <PageHead title="🧾 Conferência de faturas de transporte" sub="A fatura do transportador é comparada com o custo esperado das ordens e viagens do período (pelo tarifário)">
        <button
          className="btn primary"
          onClick={() => setEdit({ carrierId: '', reference: '', date: today(), periodFrom: `${today().slice(0, 7)}-01`, periodTo: today(), amount: '', notes: '' })}
        >
          + Fatura
        </button>
      </PageHead>
      <DataTable
        rows={data}
        exportTitle="Faturas de transporte"
        empty="Sem faturas de transportadores."
        onRow={(i: any) => nav(`/logistica/tms/faturas/${i.id}`)}
        columns={[
          { h: 'Transportador', r: (i: any) => <strong>{i.carrierName}</strong> },
          { h: 'Fatura', r: (i: any) => i.reference },
          { h: 'Data', r: (i: any) => dd(i.date) },
          { h: 'Período', r: (i: any) => `${dd(i.periodFrom)} → ${dd(i.periodTo)}` },
          { h: 'Ordens', r: (i: any) => i.orders, num: true },
          { h: 'Faturado', r: (i: any) => eur(i.amount), num: true },
          { h: 'Esperado', r: (i: any) => eur(i.expected), num: true },
          { h: 'Diferença', r: (i: any) => <span className={Math.abs(i.diff) > 0.01 ? 'neg' : ''}>{eur(i.diff)}</span>, num: true },
          { h: 'Estado', r: (i: any) => <TSt s={i.status} /> },
        ]}
      />
      {edit && (
        <Modal
          title="Registar fatura de transportador"
          onClose={() => setEdit(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy || !edit.carrierId || !edit.reference || !edit.amount}
              onClick={() =>
                run(async () => {
                  const r = await post<any>('/tms/carriers/invoices', { ...edit, amount: String(edit.amount).replace(',', '.') });
                  setEdit(null);
                  refresh();
                  nav(`/logistica/tms/faturas/${r.id}`);
                }, 'Fatura registada e conferida')
              }
            >
              Registar e conferir
            </button>
          }
        >
          <div className="form-grid">
            <CarrierSelect value={edit.carrierId} onChange={(v) => setEdit({ ...edit, carrierId: v })} />
            <Field label="Nº da fatura">
              <input value={edit.reference} onChange={(e) => setEdit({ ...edit, reference: e.target.value })} />
            </Field>
            <Field label="Data">
              <input type="date" value={edit.date} onChange={(e) => setEdit({ ...edit, date: e.target.value })} />
            </Field>
            <Field label="Valor (€)">
              <input value={edit.amount} onChange={(e) => setEdit({ ...edit, amount: e.target.value })} inputMode="decimal" />
            </Field>
            <Field label="Serviços de">
              <input type="date" value={edit.periodFrom} onChange={(e) => setEdit({ ...edit, periodFrom: e.target.value })} />
            </Field>
            <Field label="até">
              <input type="date" value={edit.periodTo} onChange={(e) => setEdit({ ...edit, periodTo: e.target.value })} />
            </Field>
            <Field label="Notas" className="span-2">
              <input value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}

export function CarrierInvoiceView() {
  const { id } = useParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const { data: i } = useTms(`/tms/carriers/invoices/${id}`);
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  if (!i) return <Loading />;
  const diff = Number(i.amount) - Number(i.expected);
  return (
    <>
      <PageHead title={`🧾 Fatura ${i.reference}`} sub={`${dd(i.period_from)} → ${dd(i.period_to)}`}>
        <button className="btn" onClick={() => nav(-1)}>
          ← Voltar
        </button>
        {i.status !== 'LIQUIDADA' && (
          <>
            <button className="btn" disabled={busy} onClick={() => run(async () => (await post(`/tms/carriers/invoices/${i.id}/check`), refresh()), 'Fatura conferida de novo')}>
              🔁 Conferir
            </button>
            <button className="btn" disabled={busy} onClick={() => run(async () => (await post(`/tms/carriers/invoices/${i.id}/dispute`), refresh()), 'Fatura reclamada')}>
              ⚠️ Reclamar
            </button>
            {can('MANAGER') && (
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => confirm('Marcar como liquidada?') && run(async () => (await post(`/tms/carriers/invoices/${i.id}/pay`), refresh()), 'Fatura liquidada')}
              >
                💶 Liquidar
              </button>
            )}
          </>
        )}
      </PageHead>
      <KpiGrid>
        <Kpi label="Estado" value={null} sub={<TSt s={i.status} />} />
        <Kpi label="Faturado" value={Number(i.amount)} fmt={fmtEur} />
        <Kpi label="Esperado pelo tarifário" value={Number(i.expected)} fmt={fmtEur} />
        <Kpi label="Diferença" value={diff} fmt={fmtEur} tone={Math.abs(diff) > 0.01 ? 'bad' : 'good'} />
      </KpiGrid>
      {i.notes && <p className="muted">{i.notes}</p>}
      <Section title="Ordens incluídas">
        <DataTable
          rows={i.orders}
          exportTitle={`Fatura ${i.reference}`}
          empty="Sem ordens no período."
          onRow={(o: any) => nav(`/logistica/tms/ordens/${o.id}`)}
          columns={[
            { h: 'Nº', r: (o: any) => <strong>{o.number}</strong> },
            { h: 'Data', r: (o: any) => dd(o.date) },
            { h: 'Destino', r: (o: any) => `${o.destName} · ${o.destCity}` },
            { h: 'Peso', r: (o: any) => kgf(o.weightKg), num: true },
            { h: 'Estado', r: (o: any) => <TSt s={o.status} /> },
            { h: 'Custo esperado', r: (o: any) => eur(o.cost), num: true },
          ]}
        />
      </Section>
      {i.trips?.length > 0 && (
        <Section title="Viagens incluídas">
          <DataTable
            rows={i.trips}
            noExport
            columns={[
              { h: 'Viagem', r: (t: any) => `V${t.number}` },
              { h: 'Data', r: (t: any) => dd(t.date) },
              { h: 'Km', r: (t: any) => n1(t.km), num: true },
              { h: 'Custo', r: (t: any) => eur(t.cost), num: true },
            ]}
          />
        </Section>
      )}
    </>
  );
}

/** Liquidação a transportadores */
export function Settlement() {
  const { data } = useTms<any[]>('/tms/carriers/settlement');
  const tot = (data ?? []).reduce((a, c) => ({ toPay: a.toPay + c.toPay, disputed: a.disputed + c.disputed, ni: a.ni + c.notInvoiced }), { toPay: 0, disputed: 0, ni: 0 });
  return (
    <>
      <PageHead title="💶 Liquidação a transportadores" sub="O que há a pagar (faturas conferidas), em reclamação e serviços feitos ainda não faturados" />
      <KpiGrid>
        <Kpi label="A pagar" value={tot.toPay} fmt={fmtEur} />
        <Kpi label="Em reclamação" value={tot.disputed} fmt={fmtEur} tone={tot.disputed ? 'warn' : undefined} />
        <Kpi label="Serviços por faturar" value={tot.ni} fmt={fmtEur} />
      </KpiGrid>
      <DataTable
        rows={data}
        exportTitle="Liquidação a transportadores"
        columns={[
          { h: 'Transportador', r: (c: any) => <strong>{c.name}</strong> },
          { h: 'A pagar', r: (c: any) => eur(c.toPay), num: true },
          { h: 'Em reclamação', r: (c: any) => eur(c.disputed), num: true },
          { h: 'Por faturar', r: (c: any) => eur(c.notInvoiced), num: true },
          { h: 'Pago 12 meses', r: (c: any) => eur(c.paid12m), num: true },
        ]}
      />
    </>
  );
}
