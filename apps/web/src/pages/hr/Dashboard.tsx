import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BarList, ChartCard, ChartGrid, ColumnChart, Meter, fmtEur0, fmtInt, fmtPct, Kpi, KpiGrid, LineChart } from '../../components/charts';
import { DataTable, Loading, PageHead } from '../../components/ui';
import { ABSENCE, AlertList, dhm, n1, pctf, Section, useHr } from './common';

const SH = (s: string) => ({ ['TELEFONE']: 'telefone', PRESENCIAL: 'presencial', VIDEO: 'vídeo', TECNICA: 'técnica', FINAL: 'final' })[s] ?? s.toLowerCase();

/** People Control Tower: o estado das pessoas hoje, num só ecrã */
export function PeopleTower() {
  const { data: t } = useHr('/hr/intel/tower');
  const nav = useNavigate();
  if (!t) return <Loading />;
  return (
    <>
      <PageHead title="🗼 People Control Tower" sub="Efetivo, presenças, aprovações, recrutamento e alertas de hoje" />
      <KpiGrid>
        <Kpi label="Colaboradores ativos" value={t.headcount} fmt={fmtInt} sub={`${n1(t.fte)} ETI`} onClick={() => nav('/rh/organizacao/organograma')} />
        <Kpi label="Ausentes hoje" value={t.absentToday.length} fmt={fmtInt} sub={`${t.onVacation} de férias`} onClick={() => nav('/rh/ferias/mapa')} />
        <Kpi label="Aprovações pendentes" value={t.pending.total} fmt={fmtInt} tone={t.pending.total ? 'warn' : undefined} onClick={() => nav('/rh/ferias/pedidos')} />
        <Kpi label="Vagas abertas" value={t.recruitment.open} fmt={fmtInt} sub={`${t.recruitment.pipeline} candidatos em processo`} onClick={() => nav('/rh/recrutamento/vagas')} />
        <Kpi label="Custo mensal de pessoal" value={t.monthlyCost} fmt={fmtEur0} sub={`${fmtEur0(t.avgCost)} por pessoa`} onClick={() => nav('/rh/intelligence/custos')} />
        <Kpi
          label="Rotatividade (12 meses)"
          value={t.turnover12}
          fmt={fmtPct}
          invert
          sub={`${t.hiresYtd} entradas · ${t.exitsYtd} saídas este ano`}
          onClick={() => nav('/rh/intelligence/retencao')}
        />
        <Kpi
          label="Absentismo do mês"
          value={t.absenteeism.rate}
          fmt={fmtPct}
          tone={t.absenteeism.rate > 4 ? 'bad' : undefined}
          onClick={() => nav('/rh/intelligence/absentismo')}
        />
        <Kpi label="eNPS" value={t.enps?.score ?? null} fmt={fmtInt} sub={t.enps ? `${t.enps.n} respostas` : 'sem inquérito'} onClick={() => nav('/rh/bem-estar/satisfacao')} />
      </KpiGrid>
      <ChartGrid>
        <Section title="🔔 Alertas" actions={<Link to="/rh/alertas">Ver todos ({t.alertsTotal})</Link>}>
          <AlertList items={t.alerts} />
        </Section>
        <Section title="✅ Por aprovar">
          <div className="stack" style={{ gap: 6 }}>
            {[
              ['🏖️ Férias e ausências', t.pending.leave, '/rh/ferias/pedidos'],
              ['⏱️ Horas extra', t.pending.overtime, '/rh/tempos/horas-extra'],
              ['🏆 Prémios', t.pending.bonuses, '/rh/salarios/premios'],
              ['🧾 Despesas', t.pending.expenses, '/rh/despesas/despesas'],
              ['✈️ Deslocações', t.pending.travel, '/rh/despesas/ajudas-custo'],
            ].map(([l, n, to]) => (
              <Link key={String(to)} to={String(to)} className="row" style={{ justifyContent: 'space-between' }}>
                <span>{l}</span>
                <span className={`badge ${n ? 'orange' : ''}`}>{n}</span>
              </Link>
            ))}
          </div>
        </Section>
        <Section title="🏖️ Ausentes hoje">
          {t.absentToday.length ? (
            <DataTable
              noExport
              rows={t.absentToday}
              columns={[
                { h: 'Colaborador', r: (a: any) => a.name },
                { h: 'Motivo', r: (a: any) => ABSENCE[a.type] ?? a.type },
                { h: 'Até', r: (a: any) => a.endDate?.slice(0, 10) },
              ]}
            />
          ) : (
            <div className="muted small">Toda a equipa está presente.</div>
          )}
        </Section>
        <Section title="🎯 Entrevistas (7 dias)" actions={<Link to="/rh/recrutamento/entrevistas">Agenda</Link>}>
          {t.recruitment.interviews.length ? (
            t.recruitment.interviews.map((i: any, k: number) => (
              <div key={k} className="row" style={{ justifyContent: 'space-between' }}>
                <span>
                  {i.name}{' '}
                  <span className="muted small">
                    · {i.title} · {SH(i.kind)}
                  </span>
                </span>
                <span className="muted small">{dhm(i.at)}</span>
              </div>
            ))
          ) : (
            <div className="muted small">Sem entrevistas agendadas.</div>
          )}
        </Section>
        <ChartCard
          title="Entradas e saídas"
          sub="Últimos 12 meses"
          table={{
            rows: t.flows,
            columns: [
              { h: 'Mês', r: (r: any) => r.label },
              { h: 'Entradas', r: (r: any) => r.hires, num: true },
              { h: 'Saídas', r: (r: any) => r.exits, num: true },
            ],
          }}
        >
          <ColumnChart
            labels={t.flows.map((f: any) => f.label)}
            series={[
              { name: 'Entradas', values: t.flows.map((f: any) => f.hires) },
              { name: 'Saídas', values: t.flows.map((f: any) => f.exits) },
            ]}
            fmt={fmtInt}
            height={200}
          />
        </ChartCard>
        <ChartCard title="Efetivo por departamento">
          <BarList items={t.byDepartment.map((d: any) => ({ id: d.label, label: d.label, value: d.value }))} fmt={fmtInt} showDelta={false} />
        </ChartCard>
        <Section title="📚 Formação do ano">
          <div className="muted small">
            {n1(t.training.hours)} de {t.training.target} horas obrigatórias ({pctf(t.training.target ? (t.training.hours / t.training.target) * 100 : 0)})
          </div>
          <Meter value={t.training.hours} max={t.training.target || 1} fmt={(v) => `${n1(v)} h`} />
        </Section>
        <Section title="🎂 Aniversários do mês">
          {t.birthdays.length ? (
            t.birthdays.map((b: any) => (
              <div key={b.name}>
                {b.day} · {b.name}
              </div>
            ))
          ) : (
            <div className="muted small">Ninguém faz anos este mês.</div>
          )}
        </Section>
      </ChartGrid>
    </>
  );
}

export function PeopleKpis() {
  const { data: k } = useHr('/hr/intel/kpis');
  if (!k) return <Loading />;
  return (
    <>
      <PageHead title="🎯 Indicadores de RH" sub="Os principais indicadores de pessoas, calculados com os dados da empresa" />
      <KpiGrid>
        <Kpi label="Efetivo" value={k.headcount} fmt={fmtInt} sub={`${n1(k.fte)} ETI`} />
        <Kpi label="Rotatividade (12 meses)" value={k.turnover12} fmt={fmtPct} invert />
        <Kpi
          label="Absentismo (mês)"
          value={k.absenteeism}
          fmt={fmtPct}
          invert
          sub={`média 12 meses ${pctf(k.absenteeismAvg)}`}
          spark={k.absenteeismMonths.map((m: any) => m.value)}
        />
        <Kpi label="Faturação por ETI (12 meses)" value={k.revenuePerFte} fmt={fmtEur0} />
        <Kpi label="Custo de pessoal / faturação" value={k.laborCostPct} fmt={fmtPct} invert />
        <Kpi label="Custo médio por pessoa / mês" value={k.avgCost} fmt={fmtEur0} />
        <Kpi label="Horas extra (ano)" value={k.overtimeHours} fmt={fmtInt} sub={fmtEur0(k.overtimeCost)} />
        <Kpi label="Formação por pessoa (h)" value={k.trainingHoursPerHead} fmt={(v) => n1(v)} sub={`custo ${fmtEur0(k.trainingCost)}`} />
        <Kpi label="Avaliações concluídas" value={k.reviewsDone} fmt={fmtInt} sub={k.reviewAvg ? `média ${n1(k.reviewAvg)} / 5` : undefined} />
        <Kpi label="eNPS" value={k.enps?.score ?? null} fmt={fmtInt} />
        <Kpi label="Entradas no ano" value={k.hiresYtd} fmt={fmtInt} />
        <Kpi label="Saídas no ano" value={k.exitsYtd} fmt={fmtInt} invert />
      </KpiGrid>
      <ChartCard
        title="Taxa de absentismo"
        sub="Dias úteis de ausência (exceto férias) ÷ dias úteis possíveis"
        table={{
          rows: k.absenteeismMonths,
          columns: [
            { h: 'Mês', r: (r: any) => r.label },
            { h: 'Taxa', r: (r: any) => pctf(r.value), num: true },
          ],
        }}
      >
        <LineChart
          labels={k.absenteeismMonths.map((m: any) => m.label)}
          series={[{ name: 'Absentismo', values: k.absenteeismMonths.map((m: any) => m.value), area: true }]}
          fmt={fmtPct}
          height={220}
        />
      </ChartCard>
    </>
  );
}

export function PeopleAlerts() {
  const { data = [] } = useHr<any[]>('/hr/intel/alerts');
  const [area, setArea] = useState('');
  const areas = useMemo(() => [...new Set(data.map((a) => a.area))], [data]);
  const shown = area ? data.filter((a) => a.area === area) : data;
  return (
    <>
      <PageHead title="🔔 Alertas de RH" sub="Contratos, documentos, exames, limites legais, aprovações e tarefas em atraso" />
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        <button className={`btn small ${area ? '' : 'primary'}`} onClick={() => setArea('')}>
          Todos ({data.length})
        </button>
        {areas.map((a) => (
          <button key={a} className={`btn small ${area === a ? 'primary' : ''}`} onClick={() => setArea(a)}>
            {a} ({data.filter((x) => x.area === a).length})
          </button>
        ))}
      </div>
      <section className="card">
        <AlertList items={shown} />
      </section>
    </>
  );
}
