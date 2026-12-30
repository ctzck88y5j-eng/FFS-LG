import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { get, put, qs } from '../../lib/api';
import { eur } from '../../lib/format';
import { Empty, Field, Loading, PageHead, useAction } from '../../components/ui';
import { BarList, C_CUR, fmtEur0, fmtInt, Kpi, KpiGrid, Sparkline } from '../../components/charts';
import { monthName, thisMonth } from './PartnerActions';

const pctTxt = (v: number | null) => (v == null ? '—' : `${v > 0 ? '+' : ''}${new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 1 }).format(v)}%`);
const shiftMonth = (ym: string, k: number) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + k, 1)).toISOString().slice(0, 7);

/** Texto do resumo para enviar ou apresentar ao parceiro */
function summaryText(p: any, month: string, note: { positives: string; negatives: string; nextSteps: string }) {
  const L = [`Resumo de ${monthName(month)} — ${p.name}`, ''];
  L.push(`Vendas: ${eur(p.net)} (${pctTxt(p.vsMonth)} vs mês anterior · ${pctTxt(p.vsYear)} vs ${monthName(shiftMonth(month, -12))})`);
  L.push(
    `Clientes a comprar: ${p.customers}${p.customersPrevYear ? ` (${p.customersPrevYear} há um ano)` : ''} · novos: ${p.newCustomers.length} · sem compras este mês: ${p.lostCount}`,
  );
  if (p.discount || p.offers) L.push(`Descontos concedidos: ${eur(p.discount)} · ofertas: ${eur(p.offers)}`);
  if (p.topProducts.length) {
    L.push('', 'Artigos mais vendidos:');
    p.topProducts.forEach((x: any) => L.push(`• ${x.label}: ${eur(x.net)}`));
  }
  if (note.positives.trim()) L.push('', 'Pontos positivos:', note.positives.trim());
  if (note.negatives.trim()) L.push('', 'Pontos negativos:', note.negatives.trim());
  if (note.nextSteps.trim()) L.push('', 'Próximos passos:', note.nextSteps.trim());
  return L.join('\n');
}

/** Resumo mensal por parceiro: números do mês e o que correu bem e mal, escrito pela equipa. */
export function PartnerSummary() {
  const [month, setMonth] = useState(thisMonth());
  const [only, setOnly] = useState('');
  const { data } = useQuery({ queryKey: ['partner-summary', month], queryFn: () => get('/partner-summary' + qs({ month })) });
  const items: any[] = (data?.items ?? []).filter((p: any) => !only || p.id === only);
  return (
    <>
      <PageHead
        title="📝 Resumo mensal por parceiro"
        sub="Vendas do mês contra o mês anterior e o ano anterior, clientes ganhos e perdidos, e os pontos positivos e negativos de cada parceiro"
      />
      <div className="card row" style={{ gap: 12, alignItems: 'end' }}>
        <div className="row" style={{ gap: 4, alignItems: 'end' }}>
          <button className="btn small" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Mês anterior">
            ◀
          </button>
          <Field label="Mês">
            <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          </Field>
          <button className="btn small" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Mês seguinte">
            ▶
          </button>
        </div>
        <Field label="Parceiro">
          <select value={only} onChange={(e) => setOnly(e.target.value)}>
            <option value="">Todos</option>
            {(data?.allPartners ?? []).map((p: any) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {!data ? (
        <Loading />
      ) : !items.length ? (
        <div className="card">
          <Empty>Sem vendas de artigos de parceiros em {monthName(month)}.</Empty>
        </div>
      ) : (
        items.map((p) => <PartnerCard key={p.id + month} p={p} month={month} />)
      )}
    </>
  );
}

function PartnerCard({ p, month }: { p: any; month: string }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [note, setNote] = useState({ positives: p.note?.positives ?? '', negatives: p.note?.negatives ?? '', nextSteps: p.note?.nextSteps ?? '' });
  const [dirty, setDirty] = useState(false);
  useEffect(() => setDirty(false), [p.id, month]);
  const set = (k: keyof typeof note, v: string) => {
    setNote((n) => ({ ...n, [k]: v }));
    setDirty(true);
  };
  const save = () =>
    run(async () => {
      await put(`/partner-summary/${p.id}/${month}`, note);
      setDirty(false);
      qc.invalidateQueries({ queryKey: ['partner-summary'] });
    }, 'Resumo guardado');
  const ym = monthName(shiftMonth(month, -12));
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0 }}>{p.name}</h3>
        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <span className="muted small">últimos 12 meses</span>
          <Sparkline values={p.trend} color={C_CUR} />
          <Link className="btn small" to={`/analise/parceiros/acoes`}>
            📣 {p.actions} {p.actions === 1 ? 'ação' : 'ações'}
          </Link>
          <button className="btn small" onClick={() => run(() => navigator.clipboard.writeText(summaryText(p, month, note)), 'Resumo copiado')}>
            📋 Copiar resumo
          </button>
        </div>
      </div>
      <KpiGrid>
        <Kpi label="Vendas do mês" value={p.net} prev={p.prevMonth} fmt={fmtEur0} sub={`mês anterior: ${eur(p.prevMonth)}`} />
        <Kpi label={`Em ${ym}`} value={p.prevYear} fmt={fmtEur0} sub={p.vsYear == null ? 'sem vendas há um ano' : `este ano ${pctTxt(p.vsYear)}`} />
        <Kpi
          label="Clientes a comprar"
          value={p.customers}
          prev={p.customersPrevYear || undefined}
          fmt={fmtInt}
          sub={`${p.newCustomers.length} novos · ${p.lostCount} sem compras`}
        />
        <Kpi label="Descontos e ofertas" value={p.discount + p.offers} fmt={fmtEur0} sub={`Desc. ${eur(p.discount)} · ofertas ${eur(p.offers)}`} />
      </KpiGrid>
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', marginTop: 12 }}>
        <div>
          <strong>Artigos mais vendidos</strong>
          {p.topProducts.length ? (
            <BarList items={p.topProducts.map((x: any) => ({ id: x.id, label: x.label, value: x.net, prev: x.prev, sub: `${fmtInt(x.qty)} un.` }))} />
          ) : (
            <div className="muted">—</div>
          )}
        </div>
        <div>
          <strong>Clientes principais</strong>
          {p.topCustomers.length ? (
            <BarList items={p.topCustomers.map((x: any) => ({ id: x.id, label: x.name, value: x.net }))} showDelta={false} />
          ) : (
            <div className="muted">—</div>
          )}
        </div>
        <div>
          <strong>🆕 Clientes novos ({p.newCustomers.length})</strong>
          <div className="muted small">Compraram este mês e não nos 12 meses anteriores</div>
          <ul style={{ margin: '6px 0', paddingLeft: 18 }}>
            {p.newCustomers.slice(0, 10).map((c: any) => (
              <li key={c.id}>
                <Link to={`/clientes/${c.id}`}>{c.name}</Link> · {eur(c.net)}
              </li>
            ))}
          </ul>
          <strong>⚠️ Deixaram de comprar ({p.lostCount})</strong>
          <div className="muted small">Compraram nos 3 meses anteriores e não este mês</div>
          <ul style={{ margin: '6px 0', paddingLeft: 18 }}>
            {p.lostCustomers.map((c: any) => (
              <li key={c.id}>
                <Link to={`/clientes/${c.id}`}>{c.name}</Link> · {eur(c.last3)} nos 3 meses
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="form-grid" style={{ marginTop: 12 }}>
        <Field label="✅ Pontos positivos">
          <textarea
            rows={4}
            value={note.positives}
            onChange={(e) => set('positives', e.target.value)}
            placeholder="O que correu bem: clientes ganhos, artigos que cresceram, ações com bom retorno…"
          />
        </Field>
        <Field label="❌ Pontos negativos">
          <textarea
            rows={4}
            value={note.negatives}
            onChange={(e) => set('negatives', e.target.value)}
            placeholder="O que correu mal: ruturas, clientes perdidos, preços, concorrência…"
          />
        </Field>
        <Field label="➡️ Próximos passos">
          <textarea rows={4} value={note.nextSteps} onChange={(e) => set('nextSteps', e.target.value)} placeholder="O que fazer no próximo mês e o que pedir ao parceiro" />
        </Field>
      </div>
      <div className="row" style={{ justifyContent: 'space-between', marginTop: 8 }}>
        <span className="muted small">
          {p.note?.updatedByName
            ? `Atualizado por ${p.note.updatedByName} em ${new Date(p.note.updatedAt).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' })}`
            : 'Ainda sem notas deste mês'}
        </span>
        <button className="btn primary" onClick={save} disabled={busy || !dirty}>
          Guardar resumo
        </button>
      </div>
    </div>
  );
}
