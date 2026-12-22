import { useEffect, useState } from 'react';
import { BarList, ChartCard, ChartGrid, Kpi, KpiGrid } from '../../components/charts';
import { DataTable, Field, Loading, PageHead, useAction } from '../../components/ui';
import { post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { BODY, e0, ExCrud, ExFile, Go, i0, KV, Note, o, p1, ref, RISK_CAT, type Row, Section, sl, St, useEx, useExRefresh, x2 } from './common';

// ───────────── GESTÃO DE RISCOS ─────────────

const LVL = { '1': '1 — Muito baixa', '2': '2 — Baixa', '3': '3 — Média', '4': '4 — Alta', '5': '5 — Muito alta' };
const IMP = { '1': '1 — Insignificante', '2': '2 — Menor', '3': '3 — Moderado', '4': '4 — Grave', '5': '5 — Catastrófico' };
const lvlTone = (s: number) => (s >= 15 ? 'bad' : s >= 8 ? 'warn' : 'good');
const LEVEL = ({ s }: { s?: number }) =>
  s == null ? null : (
    <span className={`badge ${s >= 15 ? 'red' : s >= 8 ? 'amber' : 'green'}`}>
      {s >= 15 ? 'Crítico' : s >= 8 ? 'Alto' : s >= 4 ? 'Médio' : 'Baixo'} ({s})
    </span>
  );

const riskFields = (cat?: string) => [
  { k: 'category', label: 'Categoria', type: 'select' as const, options: RISK_CAT, req: true, def: cat },
  { k: 'title', label: 'Risco', req: true, span: true },
  { k: 'cause', label: 'Causa', type: 'textarea' as const },
  { k: 'consequence', label: 'Consequência', type: 'textarea' as const },
  { k: 'probability', label: 'Probabilidade', type: 'select' as const, options: LVL, req: true, def: '3' },
  { k: 'impact', label: 'Impacto', type: 'select' as const, options: IMP, req: true, def: '3' },
  { k: 'exposure', label: 'Exposição financeira estimada (€)', type: 'number' as const },
  { k: 'owner', label: 'Responsável' },
  { k: 'mitigation', label: 'Medidas de mitigação', type: 'textarea' as const },
  { k: 'residualProbability', label: 'Probabilidade residual', type: 'select' as const, options: LVL, req: true, def: '2' },
  { k: 'residualImpact', label: 'Impacto residual', type: 'select' as const, options: IMP, req: true, def: '2' },
  { k: 'contingency', label: 'Plano de contingência', type: 'textarea' as const },
  { k: 'trigger', label: 'Sinal de ativação da contingência', span: true },
  { k: 'status', label: 'Estado', type: 'select' as const, options: o(['ATIVO', 'MITIGADO', 'ACEITE', 'FECHADO']), req: true },
  { k: 'reviewDate', label: 'Próxima revisão', type: 'date' as const },
];
const riskCols = [
  { h: 'N.º', r: (r: Row) => r.number },
  { h: 'Risco', r: (r: Row) => r.title },
  { h: 'P × I', r: (r: Row) => `${r.probability} × ${r.impact}`, num: true },
  { h: 'Inerente', r: (r: Row) => <LEVEL s={r.score} /> },
  { h: 'Residual', r: (r: Row) => <LEVEL s={r.residualScore} /> },
  { h: 'Exposição', r: (r: Row) => e0(r.exposure), num: true },
  { h: 'Responsável', r: (r: Row) => r.owner },
  { h: 'Mitigação', r: (r: Row) => <span className="small">{r.mitigation}</span> },
  { h: 'Estado', r: (r: Row) => <St s={r.status} /> },
];

function RiskPage({ cat, title, sub, children }: { cat: string; title: string; sub: string; children?: React.ReactNode }) {
  return (
    <ExCrud
      entity="risks"
      title={title}
      sub={sub}
      params={{ category: cat }}
      filters={['q', { k: 'status', label: 'Estado', options: o(['ATIVO', 'MITIGADO', 'ACEITE', 'FECHADO']) }]}
      newLabel="➕ Novo risco"
      head={children}
      summary={(rows) => (
        <KpiGrid>
          <Kpi label="Riscos registados" value={rows.length} fmt={i0} />
          <Kpi label="Críticos (≥ 15)" value={rows.filter((r) => r.score >= 15).length} fmt={i0} tone={rows.some((r) => r.score >= 15) ? 'bad' : undefined} />
          <Kpi label="Exposição total" value={rows.reduce((t, r) => t + (Number(r.exposure) || 0), 0)} fmt={e0} />
          <Kpi
            label="Redução pela mitigação"
            value={rows.reduce((t, r) => t + r.score, 0) ? (1 - rows.reduce((t, r) => t + r.residualScore, 0) / rows.reduce((t, r) => t + r.score, 0)) * 100 : null}
            fmt={p1}
          />
        </KpiGrid>
      )}
      columns={riskCols}
      fields={riskFields(cat)}
    />
  );
}

function useRisk() {
  return useEx<Row>('risk').data;
}

export function FinancialRisks() {
  const r = useRisk();
  const f = r?.measured.financial;
  return (
    <RiskPage cat="FINANCEIRO" title="💶 Riscos financeiros" sub="Liquidez, taxa de juro, crédito bancário, câmbio e solvabilidade">
      {f && (
        <Section title="📏 Indicadores medidos pelo ERP" actions={<Go to="/executive/fin/debt">Endividamento</Go>}>
          <KV
            rows={[
              ['Dívida líquida / EBITDA', x2(f.netDebtToEbitda), f.netDebtToEbitda > 3.5 ? '🔴 elevado' : '🟢'],
              ['Cobertura do serviço da dívida (DSCR)', x2(f.dscr), f.dscr != null && f.dscr < 1.2 ? '🔴 abaixo de 1,2x' : '🟢'],
              ['Cobertura dos juros', x2(f.interestCover)],
              ['Liquidez geral', x2(f.currentRatio), f.currentRatio < 1 ? '🔴' : '🟢'],
              ['Autonomia financeira', p1(f.equityRatio)],
              ['Meses de gastos cobertos pela caixa', i0(f.cashMonths)],
              ['Efeito anual de +1 p.p. na taxa de juro', e0(f.rateShock), `${f.loans} financiamento(s)`],
            ]}
          />
        </Section>
      )}
    </RiskPage>
  );
}

export function CommercialRisks() {
  const r = useRisk();
  const c = r?.measured.commercial;
  return (
    <RiskPage cat="COMERCIAL" title="🤝 Riscos comerciais" sub="Concentração de clientes, incobráveis, perda de mercado e preços">
      {c && (
        <ChartGrid>
          <ChartCard
            title="Concentração das vendas (12 meses)"
            sub={`Top 1 ${p1(c.concentration.top1)} · top 5 ${p1(c.concentration.top5)} · HHI ${c.concentration.hhi} (${c.concentration.level.toLowerCase()})`}
          >
            <BarList showDelta={false} items={c.concentration.top.map((x: Row) => ({ id: x.name, label: x.name, value: x.value, sub: p1(x.share) }))} />
          </ChartCard>
          <Section title="Crédito a clientes" actions={<Go to="/financeiro/receber/risco">Risco de crédito</Go>}>
            <KV
              rows={[
                ['Saldo em aberto de clientes', e0(c.overdue.open)],
                ['Vencido', e0(c.overdue.overdue), `${p1(c.overdue.pct)} do saldo`],
                ['Clientes acima do limite de crédito', i0(c.creditRisk.overLimit)],
                ['Clientes sem limite definido', i0(c.creditRisk.noLimit)],
                ...c.creditRisk.byRating.map((b: Row) => [`Rating ${b.rating}`, e0(b.balance), `${b.customers} clientes`] as [string, string, string]),
              ]}
            />
          </Section>
        </ChartGrid>
      )}
    </RiskPage>
  );
}

export function OperationalRisks() {
  return <RiskPage cat="OPERACIONAL" title="⚙️ Riscos operacionais" sub="Pessoas, processos, instalações, logística, segurança e continuidade do negócio" />;
}

export function SupplierRisks() {
  const r = useRisk();
  const s = r?.measured.suppliers;
  return (
    <RiskPage cat="FORNECEDORES" title="🏭 Riscos de fornecedores" sub="Dependência, rutura de abastecimento, preços e qualidade">
      {s && (
        <ChartCard
          title="Dependência de fornecedores (compras dos últimos 12 meses)"
          sub={`Top 1 ${p1(s.top1)} · top 5 ${p1(s.top5)} · HHI ${s.hhi} (${s.level.toLowerCase()})`}
          actions={<Go to="/compras/analise">Análise de compras</Go>}
        >
          <BarList showDelta={false} items={s.top.map((x: Row) => ({ id: x.name, label: x.name, value: x.value, sub: p1(x.share) }))} />
        </ChartCard>
      )}
    </RiskPage>
  );
}

export function TechRisks() {
  return <RiskPage cat="TECNOLOGICO" title="💻 Riscos tecnológicos" sub="Cibersegurança, falhas de sistemas, cópias de segurança, dependência de software" />;
}

function Matrix({ m, title }: { m: Row[][][]; title: string }) {
  return (
    <Section title={title}>
      <div className="risk-matrix">
        <div className="rm-ylab">Probabilidade →</div>
        <table>
          <tbody>
            {[5, 4, 3, 2, 1].map((p) => (
              <tr key={p}>
                <th>{p}</th>
                {[1, 2, 3, 4, 5].map((i) => {
                  const cell = m[p - 1]?.[i - 1] ?? [];
                  return (
                    <td key={i} className={`rm-${lvlTone(p * i)}`} title={cell.map((x) => `#${x.number} ${x.title}`).join('\n')}>
                      {cell.length ? (
                        <>
                          <b>{cell.length}</b>
                          <div className="small">{cell.map((x) => `#${x.number}`).join(' ')}</div>
                        </>
                      ) : (
                        ''
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr>
              <th />
              {[1, 2, 3, 4, 5].map((i) => (
                <th key={i}>{i}</th>
              ))}
            </tr>
          </tbody>
        </table>
        <div className="muted small" style={{ textAlign: 'center' }}>
          Impacto →
        </div>
      </div>
    </Section>
  );
}

export function RiskMatrix() {
  const r = useRisk();
  if (!r) return <Loading />;
  const active: Row[] = r.risks.filter((x: Row) => x.status !== 'FECHADO');
  return (
    <>
      <PageHead title="🎯 Matriz de riscos" sub="Probabilidade × impacto (1 a 5), antes e depois das medidas de mitigação" />
      <KpiGrid>
        <Kpi label="Riscos ativos" value={active.length} fmt={i0} />
        <Kpi label="Críticos (inerente)" value={active.filter((x) => x.score >= 15).length} fmt={i0} tone="bad" />
        <Kpi label="Críticos (residual)" value={active.filter((x) => x.residualScore >= 15).length} fmt={i0} />
        <Kpi label="Exposição total" value={active.reduce((t, x) => t + (Number(x.exposure) || 0), 0)} fmt={e0} />
      </KpiGrid>
      <ChartGrid>
        <Matrix m={r.matrix} title="Risco inerente" />
        <Matrix m={r.residual} title="Risco residual (após mitigação)" />
      </ChartGrid>
      <h3>Por categoria</h3>
      <DataTable
        noExport
        rows={Object.entries(r.byCategory).map(([k, v]) => ({ k, ...(v as Row) }))}
        columns={[
          { h: 'Categoria', r: (x: Row) => RISK_CAT[x.k] },
          { h: 'Riscos', r: (x: Row) => x.count, num: true },
          { h: 'Críticos', r: (x: Row) => x.critical || '—', num: true },
          { h: 'Pontuação média', r: (x: Row) => x.avgScore, num: true },
          { h: 'Exposição', r: (x: Row) => e0(x.exposure), num: true },
        ]}
      />
      <h3>Registo de riscos</h3>
      <DataTable
        rows={[...active].sort((a, b) => b.score - a.score)}
        exportTitle="Registo de riscos"
        columns={[{ h: 'Categoria', r: (x: Row) => RISK_CAT[x.category] }, ...riskCols]}
      />
      <Note>Nível: crítico ≥ 15, alto 8–14, médio 4–7, baixo ≤ 3.</Note>
    </>
  );
}

export function Contingency() {
  const r = useRisk();
  if (!r) return <Loading />;
  const rows: Row[] = r.risks.filter((x: Row) => x.status !== 'FECHADO').sort((a: Row, b: Row) => b.score - a.score);
  return (
    <>
      <PageHead title="🛟 Planos de contingência" sub="O que fazer quando um risco se materializa: sinal de ativação, resposta e responsável" />
      <KpiGrid>
        <Kpi label="Riscos com plano" value={rows.filter((x) => x.contingency).length} fmt={i0} />
        <Kpi
          label="Riscos altos/críticos sem plano"
          value={rows.filter((x) => !x.contingency && x.score >= 8).length}
          fmt={i0}
          tone={rows.some((x) => !x.contingency && x.score >= 8) ? 'bad' : 'good'}
        />
        <Kpi label="Revisões em atraso" value={rows.filter((x) => x.reviewDate && x.reviewDate < new Date().toISOString().slice(0, 10)).length} fmt={i0} />
      </KpiGrid>
      <DataTable
        rows={rows}
        exportTitle="Planos de contingência"
        columns={[
          { h: 'Risco', r: (x: Row) => `#${x.number} ${x.title}` },
          { h: 'Categoria', r: (x: Row) => RISK_CAT[x.category] },
          { h: 'Nível', r: (x: Row) => <LEVEL s={x.score} /> },
          { h: 'Sinal de ativação', r: (x: Row) => <span className="small">{x.trigger || '—'}</span> },
          { h: 'Plano de contingência', r: (x: Row) => (x.contingency ? <span className="small">{x.contingency}</span> : <span className="neg small">Sem plano</span>) },
          { h: 'Responsável', r: (x: Row) => x.owner },
          { h: 'Revisão', r: (x: Row) => x.reviewDate ?? '—' },
        ]}
      />
      <Note>
        Para editar, abra o risco na respetiva categoria (<Go to="/executive/risk/financial">financeiros</Go>, <Go to="/executive/risk/commercial">comerciais</Go>,{' '}
        <Go to="/executive/risk/operational">operacionais</Go>, <Go to="/executive/risk/suppliers">fornecedores</Go>, <Go to="/executive/risk/technology">tecnológicos</Go>).
      </Note>
    </>
  );
}

// ───────────── GOVERNANCE & COMPLIANCE ─────────────

export function Governance() {
  return (
    <ExCrud
      entity="bodies"
      title="🏛️ Governação empresarial"
      sub="Órgãos sociais e respetivos membros, mandatos e composição (Código das Sociedades Comerciais)"
      newLabel="➕ Novo membro"
      filters={[{ k: 'body', label: 'Órgão', options: BODY }]}
      summary={(rows) => {
        const today = new Date().toISOString().slice(0, 10);
        return (
          <KpiGrid>
            <Kpi label="Membros" value={rows.length} fmt={i0} />
            <Kpi label="Independentes" value={rows.filter((r) => r.independent).length} fmt={i0} />
            <Kpi label="Mulheres" value={rows.length ? (rows.filter((r) => r.gender === 'F').length / rows.length) * 100 : null} fmt={p1} />
            <Kpi
              label="Mandatos terminados"
              value={rows.filter((r) => r.endDate && r.endDate < today).length}
              fmt={i0}
              tone={rows.some((r) => r.endDate && r.endDate < today) ? 'warn' : undefined}
            />
          </KpiGrid>
        );
      }}
      columns={[
        { h: 'Órgão', r: (r) => BODY[r.body] },
        { h: 'Nome', r: (r) => r.name },
        { h: 'Cargo', r: (r) => r.role },
        { h: 'Executivo', r: (r) => (r.executive ? 'Sim' : '—') },
        { h: 'Independente', r: (r) => (r.independent ? 'Sim' : '—') },
        { h: 'Mandato', r: (r) => `${r.startDate ?? '?'} a ${r.endDate ?? '?'}` },
      ]}
      fields={[
        { k: 'body', label: 'Órgão', type: 'select', options: BODY, req: true },
        { k: 'name', label: 'Nome', req: true },
        { k: 'role', label: 'Cargo' },
        { k: 'executive', label: 'Executivo', type: 'bool' },
        { k: 'independent', label: 'Independente', type: 'bool' },
        { k: 'gender', label: 'Género', type: 'select', options: { F: 'Feminino', M: 'Masculino' } },
        { k: 'startDate', label: 'Início do mandato', type: 'date' },
        { k: 'endDate', label: 'Fim do mandato', type: 'date' },
        { k: 'notes', label: 'Notas', span: true },
      ]}
    >
      <Note>Mandatos: gerentes por tempo indeterminado salvo o contrato (CSC, art. 256.º); administradores e conselho fiscal até 4 anos, renováveis (art. 391.º e 415.º).</Note>
    </ExCrud>
  );
}

export function Obligations() {
  const [y, setY] = useState(new Date().getFullYear());
  const { data } = useEx<Row>('obligations', { year: y });
  const refresh = useExRefresh();
  const { run } = useAction();
  const { can } = useAuth();
  const [f, setF] = useState<'all' | 'open' | 'late'>('open');
  if (!data) return <Loading />;
  const items: Row[] = data.items.filter((i: Row) => (f === 'all' ? true : f === 'late' ? !i.done && i.daysLeft < 0 : !i.done));
  const toggle = (i: Row) =>
    run(
      async () => {
        await post('/exec/obligations', { key: i.key, done: !i.done });
        refresh();
      },
      i.done ? 'Marcada como por cumprir' : 'Marcada como cumprida',
    );
  return (
    <>
      <PageHead title="⚖️ Obrigações legais" sub="Calendário societário e fiscal da empresa (CSC, CIRC, IES, RCBE…); as obrigações do ERP aparecem também em Fiscalidade">
        <select value={y} onChange={(e) => setY(Number(e.target.value))}>
          {[1, 0, -1].map((i) => (
            <option key={i}>{new Date().getFullYear() + i}</option>
          ))}
        </select>
        <select value={f} onChange={(e) => setF(e.target.value as 'all')}>
          <option value="open">Por cumprir</option>
          <option value="late">Em atraso</option>
          <option value="all">Todas</option>
        </select>
      </PageHead>
      <KpiGrid>
        <Kpi label="Obrigações do ano" value={data.items.length} fmt={i0} />
        <Kpi label="Cumpridas" value={data.items.filter((i: Row) => i.done).length} fmt={i0} />
        <Kpi label="Em atraso" value={data.overdue} fmt={i0} tone={data.overdue ? 'bad' : 'good'} />
        <Kpi label="Nos próximos 30 dias" value={data.next30} fmt={i0} tone={data.next30 ? 'warn' : undefined} />
      </KpiGrid>
      <DataTable
        rows={items}
        exportTitle="Obrigações legais"
        columns={[
          { h: 'Prazo', r: (i: Row) => i.due },
          { h: 'Obrigação', r: (i: Row) => <b>{i.title}</b> },
          { h: 'Área', r: (i: Row) => i.area },
          { h: 'Exercício', r: (i: Row) => i.exercise },
          { h: 'Base legal', r: (i: Row) => <span className="small">{i.base}</span> },
          {
            h: 'Situação',
            r: (i: Row) =>
              i.done ? (
                <span className="badge green">Cumprida {i.doneAt?.slice(0, 10)}</span>
              ) : i.daysLeft < 0 ? (
                <span className="badge red">{-i.daysLeft} dias de atraso</span>
              ) : (
                <span className={`badge ${i.daysLeft <= 15 ? 'amber' : ''}`}>faltam {i.daysLeft} dias</span>
              ),
          },
          {
            h: '',
            r: (i: Row) =>
              can('MANAGER') && (
                <button className="btn small" onClick={() => toggle(i)}>
                  {i.done ? '↩️ Reabrir' : '✅ Cumprida'}
                </button>
              ),
          },
        ]}
        empty="Nada por cumprir."
      />
      <Note>As datas são as habituais para sociedades com o exercício igual ao ano civil; confirme sempre no Portal das Finanças e em eventuais prorrogações por despacho.</Note>
    </>
  );
}

const CONTRACT_KIND = o(['CLIENTE', 'FORNECEDOR', 'ARRENDAMENTO', 'SERVICOS', 'FINANCIAMENTO', 'PARCERIA', 'LICENCIAMENTO', 'SOCIETARIO', 'OUTRO']);
export function Contracts() {
  return (
    <ExCrud
      entity="contracts"
      title="📑 Contratos empresariais"
      sub="Contratos relevantes com prazos, renovação automática e pré-aviso de denúncia"
      filters={['q', { k: 'kind', label: 'Tipo', options: CONTRACT_KIND }, { k: 'status', label: 'Estado', options: o(['ATIVO', 'EM_NEGOCIACAO', 'TERMINADO', 'SUSPENSO']) }]}
      newLabel="➕ Novo contrato"
      summary={(rows) => (
        <KpiGrid>
          <Kpi label="Contratos ativos" value={rows.filter((r) => r.status === 'ATIVO').length} fmt={i0} />
          <Kpi label="Valor anual" value={rows.filter((r) => r.status === 'ATIVO').reduce((t, r) => t + (Number(r.annualValue) || 0), 0)} fmt={e0} />
          <Kpi
            label="Pré-aviso nos próximos 60 dias"
            value={rows.filter((r) => r.daysToNotice != null && r.daysToNotice >= 0 && r.daysToNotice <= 60).length}
            fmt={i0}
            tone="warn"
          />
          <Kpi label="Terminam em 90 dias" value={rows.filter((r) => r.daysToEnd != null && r.daysToEnd >= 0 && r.daysToEnd <= 90).length} fmt={i0} />
        </KpiGrid>
      )}
      columns={[
        { h: 'N.º', r: (r) => r.number },
        { h: 'Contrato', r: (r) => r.title },
        { h: 'Contraparte', r: (r) => r.counterparty },
        { h: 'Tipo', r: (r) => sl(r.kind) },
        { h: 'Valor anual', r: (r) => e0(r.annualValue), num: true },
        { h: 'Fim', r: (r) => r.endDate ?? 'indeterminado' },
        { h: 'Renovação', r: (r) => (r.autoRenew ? 'automática' : '—') },
        {
          h: 'Denunciar até',
          r: (r) =>
            r.daysToNotice == null ? (
              '—'
            ) : (
              <span className={r.daysToNotice < 0 ? 'muted' : r.daysToNotice <= 60 ? 'neg' : ''}>{r.daysToNotice < 0 ? 'prazo passou' : `${r.daysToNotice} dias`}</span>
            ),
          num: true,
        },
        { h: 'Estado', r: (r) => <St s={r.status} /> },
        { h: '📎', r: (r) => (r.fileName ? '📎' : '') },
      ]}
      fields={[
        { k: 'title', label: 'Contrato', req: true, span: true },
        { k: 'counterparty', label: 'Contraparte' },
        { k: 'kind', label: 'Tipo', type: 'select', options: CONTRACT_KIND, req: true },
        { k: 'annualValue', label: 'Valor anual (€)', type: 'number' },
        { k: 'startDate', label: 'Início', type: 'date' },
        { k: 'endDate', label: 'Fim', type: 'date' },
        { k: 'autoRenew', label: 'Renovação automática', type: 'bool' },
        { k: 'noticeDays', label: 'Pré-aviso de denúncia (dias)', type: 'number', def: 90 },
        { k: 'owner', label: 'Responsável' },
        { k: 'status', label: 'Estado', type: 'select', options: o(['ATIVO', 'EM_NEGOCIACAO', 'TERMINADO', 'SUSPENSO']), req: true },
        { k: 'notes', label: 'Notas', type: 'textarea' },
      ]}
      formExtra={(r) => r && <ExFile id={r.id} name={r.fileName} />}
    />
  );
}

const LIC_KIND = {
  LICENCA: 'Licença',
  ALVARA: 'Alvará',
  CERTIFICACAO: 'Certificação',
  ISO: 'Norma ISO',
  MARCA: 'Marca registada',
  PATENTE: 'Patente',
  AUTORIZACAO: 'Autorização',
  OUTRO: 'Outro',
};
export function Licenses() {
  return (
    <ExCrud
      entity="licenses"
      title="📜 Licenças e certificações"
      sub="Alvarás, licenças, certificações ISO, marcas e patentes, com alerta de caducidade"
      newLabel="➕ Nova licença"
      filters={['q', { k: 'kind', label: 'Tipo', options: LIC_KIND }]}
      summary={(rows) => (
        <KpiGrid>
          <Kpi label="Registos" value={rows.length} fmt={i0} />
          <Kpi
            label="Caducadas"
            value={rows.filter((r) => r.daysToExpiry != null && r.daysToExpiry < 0).length}
            fmt={i0}
            tone={rows.some((r) => r.daysToExpiry != null && r.daysToExpiry < 0) ? 'bad' : 'good'}
          />
          <Kpi label="Caducam em 90 dias" value={rows.filter((r) => r.daysToExpiry != null && r.daysToExpiry >= 0 && r.daysToExpiry <= 90).length} fmt={i0} tone="warn" />
          <Kpi label="Custo anual" value={rows.reduce((t, r) => t + (Number(r.cost) || 0), 0)} fmt={e0} />
        </KpiGrid>
      )}
      columns={[
        { h: 'Designação', r: (r) => r.name },
        { h: 'Tipo', r: (r) => LIC_KIND[r.kind as keyof typeof LIC_KIND] },
        { h: 'Entidade', r: (r) => r.issuer },
        { h: 'N.º', r: (r) => r.number },
        { h: 'Estabelecimento', r: (r) => r.siteName },
        { h: 'Validade', r: (r) => r.expires ?? 'sem prazo' },
        {
          h: 'Situação',
          r: (r) =>
            r.daysToExpiry == null ? (
              '—'
            ) : r.daysToExpiry < 0 ? (
              <span className="badge red">Caducada</span>
            ) : r.daysToExpiry <= 90 ? (
              <span className="badge amber">{r.daysToExpiry} dias</span>
            ) : (
              <span className="badge green">Válida</span>
            ),
        },
      ]}
      fields={[
        { k: 'name', label: 'Designação', req: true, span: true },
        { k: 'kind', label: 'Tipo', type: 'select', options: LIC_KIND, req: true },
        { k: 'issuer', label: 'Entidade emissora' },
        { k: 'number', label: 'Número' },
        { k: 'siteId', label: 'Estabelecimento', ...ref('sites') },
        { k: 'issued', label: 'Emissão', type: 'date' },
        { k: 'expires', label: 'Validade', type: 'date' },
        { k: 'cost', label: 'Custo anual (€)', type: 'number' },
        { k: 'owner', label: 'Responsável' },
        { k: 'notes', label: 'Notas', type: 'textarea' },
      ]}
      formExtra={(r) => r && <ExFile id={r.id} name={r.fileName} />}
    />
  );
}

const INS_KIND = {
  ACIDENTES_TRABALHO: 'Acidentes de trabalho (obrigatório)',
  MULTIRRISCOS: 'Multirriscos',
  RESPONSABILIDADE_CIVIL: 'Responsabilidade civil',
  FROTA: 'Frota automóvel',
  MERCADORIAS: 'Mercadorias transportadas',
  CREDITO: 'Seguro de crédito',
  DO_ADMINISTRADORES: 'D&O — administradores',
  CIBER: 'Riscos cibernéticos',
  SAUDE: 'Saúde',
  VIDA: 'Vida',
  OUTRO: 'Outro',
};
export function Insurance() {
  return (
    <ExCrud
      entity="insurance"
      title="🛡️ Seguros empresariais"
      sub="Apólices, capitais seguros, prémios e datas de renovação"
      newLabel="➕ Nova apólice"
      summary={(rows) => {
        const has = (k: string) => rows.some((r) => r.kind === k);
        return (
          <>
            <KpiGrid>
              <Kpi label="Apólices" value={rows.length} fmt={i0} />
              <Kpi label="Prémios anuais" value={rows.reduce((t, r) => t + (Number(r.premium) || 0), 0)} fmt={e0} />
              <Kpi label="Capital seguro" value={rows.reduce((t, r) => t + (Number(r.insuredCapital) || 0), 0)} fmt={e0} />
              <Kpi label="Renovam em 60 dias" value={rows.filter((r) => r.daysToRenewal != null && r.daysToRenewal >= 0 && r.daysToRenewal <= 60).length} fmt={i0} tone="warn" />
            </KpiGrid>
            {!has('ACIDENTES_TRABALHO') && (
              <div className="card neg">⚠️ Não está registado o seguro de acidentes de trabalho, obrigatório para todos os trabalhadores (Lei 98/2009).</div>
            )}
          </>
        );
      }}
      columns={[
        { h: 'Seguro', r: (r) => r.name },
        { h: 'Ramo', r: (r) => INS_KIND[r.kind as keyof typeof INS_KIND] },
        { h: 'Seguradora', r: (r) => r.insurer },
        { h: 'Apólice', r: (r) => r.policy },
        { h: 'Capital', r: (r) => e0(r.insuredCapital), num: true },
        { h: 'Prémio', r: (r) => e0(r.premium), num: true },
        { h: 'Franquia', r: (r) => e0(r.deductible), num: true },
        { h: 'Renovação', r: (r) => (r.renewal ? <span className={r.daysToRenewal != null && r.daysToRenewal <= 60 ? 'neg' : ''}>{r.renewal}</span> : '—') },
      ]}
      fields={[
        { k: 'name', label: 'Seguro', req: true },
        { k: 'kind', label: 'Ramo', type: 'select', options: INS_KIND, req: true },
        { k: 'insurer', label: 'Seguradora' },
        { k: 'policy', label: 'N.º da apólice' },
        { k: 'insuredCapital', label: 'Capital seguro (€)', type: 'number' },
        { k: 'premium', label: 'Prémio anual (€)', type: 'number' },
        { k: 'deductible', label: 'Franquia (€)', type: 'number' },
        { k: 'startDate', label: 'Início', type: 'date' },
        { k: 'renewal', label: 'Renovação', type: 'date' },
        { k: 'broker', label: 'Mediador' },
        { k: 'coverage', label: 'Coberturas', type: 'textarea' },
      ]}
      formExtra={(r) => r && <ExFile id={r.id} name={r.fileName} />}
    />
  );
}

export function InternalAudit() {
  const [tab, setTab] = useState<'audits' | 'findings'>('audits');
  const sw = (
    <div className="row" style={{ gap: 6, marginBottom: 8 }}>
      <button className={`btn small ${tab === 'audits' ? 'primary' : ''}`} onClick={() => setTab('audits')}>
        Auditorias
      </button>
      <button className={`btn small ${tab === 'findings' ? 'primary' : ''}`} onClick={() => setTab('findings')}>
        Constatações e recomendações
      </button>
    </div>
  );
  if (tab === 'findings')
    return (
      <ExCrud
        entity="findings"
        title="🔎 Constatações de auditoria"
        sub="Recomendações, responsáveis e prazos de implementação"
        head={sw}
        newLabel="➕ Nova constatação"
        filters={[
          { k: 'status', label: 'Estado', options: o(['ABERTA', 'EM_CURSO', 'FECHADA']) },
          { k: 'severity', label: 'Gravidade', options: o(['BAIXA', 'MEDIA', 'ALTA', 'CRITICA']) },
        ]}
        columns={[
          { h: 'Auditoria', r: (r) => <span className="small">{r.auditName}</span> },
          { h: 'Constatação', r: (r) => r.title },
          { h: 'Gravidade', r: (r) => <St s={r.severity} /> },
          { h: 'Recomendação', r: (r) => <span className="small">{r.recommendation}</span> },
          { h: 'Responsável', r: (r) => r.owner },
          { h: 'Prazo', r: (r) => <span className={r.late ? 'neg' : ''}>{r.dueDate ?? '—'}</span> },
          { h: 'Estado', r: (r) => <St s={r.status} /> },
        ]}
        fields={[
          { k: 'auditId', label: 'Auditoria', ...ref('audits', (r) => r.title), req: true },
          { k: 'title', label: 'Constatação', req: true, span: true },
          { k: 'severity', label: 'Gravidade', type: 'select', options: o(['BAIXA', 'MEDIA', 'ALTA', 'CRITICA']), req: true },
          { k: 'recommendation', label: 'Recomendação', type: 'textarea' },
          { k: 'owner', label: 'Responsável' },
          { k: 'dueDate', label: 'Prazo', type: 'date' },
          { k: 'status', label: 'Estado', type: 'select', options: o(['ABERTA', 'EM_CURSO', 'FECHADA']), req: true },
        ]}
      />
    );
  return (
    <ExCrud
      entity="audits"
      title="🔍 Auditoria interna"
      sub="Plano anual de auditorias internas, conclusões e classificação"
      head={sw}
      newLabel="➕ Nova auditoria"
      filters={['year', { k: 'status', label: 'Estado', options: o(['PLANEADA', 'EM_CURSO', 'CONCLUIDA']) }]}
      columns={[
        { h: 'N.º', r: (r) => r.number },
        { h: 'Auditoria', r: (r) => r.title },
        { h: 'Área', r: (r) => r.area },
        { h: 'Auditor', r: (r) => r.auditor },
        { h: 'Planeada', r: (r) => r.plannedDate ?? '—' },
        { h: 'Realizada', r: (r) => r.doneDate ?? '—' },
        { h: 'Classificação', r: (r) => <St s={r.rating} /> },
        { h: 'Estado', r: (r) => <St s={r.status} /> },
      ]}
      fields={[
        { k: 'title', label: 'Auditoria', req: true, span: true },
        { k: 'area', label: 'Área / processo' },
        { k: 'auditor', label: 'Auditor' },
        { k: 'scope', label: 'Âmbito', type: 'textarea' },
        { k: 'plannedDate', label: 'Data planeada', type: 'date' },
        { k: 'doneDate', label: 'Data de realização', type: 'date' },
        { k: 'rating', label: 'Classificação', type: 'select', options: o(['SATISFATORIO', 'MELHORIA', 'INSATISFATORIO']) },
        { k: 'conclusion', label: 'Conclusão', type: 'textarea' },
        { k: 'status', label: 'Estado', type: 'select', options: o(['PLANEADA', 'EM_CURSO', 'CONCLUIDA']), req: true },
      ]}
      formExtra={(r) => r && <ExFile id={r.id} name={r.fileName} />}
    />
  );
}

const PROC = o(['VENDAS', 'COMPRAS', 'TESOURARIA', 'STOCKS', 'RH', 'CONTABILIDADE', 'SISTEMAS', 'OUTRO']);
export function InternalControl() {
  const { data: chk } = useEx<Row>('controls/checks');
  return (
    <ExCrud
      entity="controls"
      title="🧷 Controlo interno"
      sub="Matriz de controlos por processo e testes automáticos sobre os dados do ERP"
      newLabel="➕ Novo controlo"
      filters={[
        { k: 'process', label: 'Processo', options: PROC },
        { k: 'result', label: 'Resultado', options: o(['NAO_TESTADO', 'EFICAZ', 'DEFICIENTE']) },
      ]}
      head={
        chk && (
          <Section title="🤖 Testes automáticos (hoje)">
            <DataTable
              noExport
              rows={chk.checks}
              columns={[
                { h: '', r: (c: Row) => (c.result === 'OK' ? '🟢' : c.result === 'INFO' ? 'ℹ️' : '🔴') },
                { h: 'Teste', r: (c: Row) => c.title },
                { h: 'Resultado', r: (c: Row) => <b>{c.value}</b>, num: true },
                { h: 'Regra', r: (c: Row) => <span className="small muted">{c.rule}</span> },
                { h: '', r: (c: Row) => c.link && <Go to={c.link}>Ver</Go> },
              ]}
            />
          </Section>
        )
      }
      columns={[
        { h: 'Processo', r: (r) => sl(r.process) },
        { h: 'Controlo', r: (r) => r.control },
        { h: 'Tipo', r: (r) => sl(r.kind) },
        { h: 'Frequência', r: (r) => sl(r.frequency) },
        { h: 'Responsável', r: (r) => r.owner },
        { h: 'Risco', r: (r) => <span className="small">{r.riskName}</span> },
        { h: 'Último teste', r: (r) => r.lastTest ?? '—' },
        { h: 'Resultado', r: (r) => <St s={r.result} /> },
      ]}
      fields={[
        { k: 'process', label: 'Processo', type: 'select', options: PROC, req: true },
        { k: 'control', label: 'Controlo', req: true, span: true },
        { k: 'objective', label: 'Objetivo', span: true },
        { k: 'kind', label: 'Tipo', type: 'select', options: o(['PREVENTIVO', 'DETETIVO', 'CORRETIVO']), req: true },
        { k: 'frequency', label: 'Frequência', type: 'select', options: o(['DIARIO', 'SEMANAL', 'MENSAL', 'TRIMESTRAL', 'ANUAL', 'POR_OPERACAO']), req: true },
        { k: 'owner', label: 'Responsável' },
        { k: 'riskId', label: 'Risco que mitiga', ...ref('risks', (r) => r.title) },
        { k: 'lastTest', label: 'Último teste', type: 'date' },
        { k: 'result', label: 'Resultado', type: 'select', options: o(['NAO_TESTADO', 'EFICAZ', 'DEFICIENTE']), req: true },
        { k: 'notes', label: 'Notas', type: 'textarea' },
      ]}
    />
  );
}

const BASIS = {
  CONTRATO: 'Execução de contrato',
  OBRIGACAO_LEGAL: 'Obrigação legal',
  CONSENTIMENTO: 'Consentimento',
  INTERESSE_LEGITIMO: 'Interesse legítimo',
  INTERESSE_VITAL: 'Interesse vital',
  INTERESSE_PUBLICO: 'Interesse público',
};
const GDPR_REQ = {
  ACESSO: 'Acesso',
  RETIFICACAO: 'Retificação',
  APAGAMENTO: 'Apagamento',
  OPOSICAO: 'Oposição',
  PORTABILIDADE: 'Portabilidade',
  LIMITACAO: 'Limitação',
  VIOLACAO_DADOS: 'Violação de dados (notificar a CNPD)',
};
export function Gdpr() {
  const [tab, setTab] = useState<'act' | 'req'>('act');
  const sw = (
    <div className="row" style={{ gap: 6, marginBottom: 8 }}>
      <button className={`btn small ${tab === 'act' ? 'primary' : ''}`} onClick={() => setTab('act')}>
        Registo de atividades (art. 30.º)
      </button>
      <button className={`btn small ${tab === 'req' ? 'primary' : ''}`} onClick={() => setTab('req')}>
        Pedidos dos titulares e violações
      </button>
    </div>
  );
  if (tab === 'req')
    return (
      <ExCrud
        entity="gdprRequests"
        title="🔐 RGPD — pedidos e violações"
        sub="Pedidos dos titulares (resposta em 1 mês, art. 12.º) e violações de dados (notificação à CNPD em 72 horas, art. 33.º)"
        head={sw}
        newLabel="➕ Novo pedido"
        filters={[{ k: 'status', label: 'Estado', options: o(['ABERTO', 'RESPONDIDO', 'RECUSADO']) }]}
        columns={[
          { h: 'N.º', r: (r) => r.number },
          { h: 'Titular / ocorrência', r: (r) => r.subject },
          { h: 'Tipo', r: (r) => GDPR_REQ[r.kind as keyof typeof GDPR_REQ] },
          { h: 'Recebido', r: (r) => r.receivedAt },
          { h: 'Prazo', r: (r) => <span className={r.overdue ? 'neg' : ''}>{r.dueDate}</span> },
          { h: 'Respondido', r: (r) => r.answeredAt ?? '—' },
          { h: 'Estado', r: (r) => (r.overdue ? <span className="badge red">Fora de prazo</span> : <St s={r.status} />) },
        ]}
        fields={[
          { k: 'subject', label: 'Titular / ocorrência', req: true },
          { k: 'kind', label: 'Tipo', type: 'select', options: GDPR_REQ, req: true },
          { k: 'receivedAt', label: 'Recebido em', type: 'date', def: new Date().toISOString().slice(0, 10) },
          { k: 'answeredAt', label: 'Respondido em', type: 'date' },
          { k: 'status', label: 'Estado', type: 'select', options: o(['ABERTO', 'RESPONDIDO', 'RECUSADO']), req: true },
          { k: 'notes', label: 'Notas', type: 'textarea' },
        ]}
        formExtra={(r) => r && <ExFile id={r.id} name={r.fileName} />}
      />
    );
  return (
    <ExCrud
      entity="gdprActivities"
      title="🔐 RGPD — registo das atividades de tratamento"
      sub="Finalidades, fundamento de licitude, categorias de dados, conservação e subcontratantes (art. 30.º do RGPD)"
      head={sw}
      newLabel="➕ Nova atividade"
      summary={(rows) => (
        <KpiGrid>
          <Kpi label="Atividades de tratamento" value={rows.length} fmt={i0} />
          <Kpi label="Com dados sensíveis" value={rows.filter((r) => r.sensitive).length} fmt={i0} />
          <Kpi label="Exigem avaliação de impacto (AIPD)" value={rows.filter((r) => r.dpiaRequired).length} fmt={i0} />
          <Kpi label="Com transferências internacionais" value={rows.filter((r) => r.transfers).length} fmt={i0} />
        </KpiGrid>
      )}
      columns={[
        { h: 'Atividade', r: (r) => r.activity },
        { h: 'Finalidade', r: (r) => <span className="small">{r.purpose}</span> },
        { h: 'Fundamento', r: (r) => BASIS[r.legalBasis as keyof typeof BASIS] },
        { h: 'Titulares', r: (r) => <span className="small">{r.subjects}</span> },
        { h: 'Conservação', r: (r) => <span className="small">{r.retention}</span> },
        { h: 'Sensíveis', r: (r) => (r.sensitive ? '⚠️' : '—') },
        { h: 'AIPD', r: (r) => (r.dpiaRequired ? 'Sim' : '—') },
      ]}
      fields={[
        { k: 'activity', label: 'Atividade de tratamento', req: true, span: true },
        { k: 'purpose', label: 'Finalidade', span: true },
        { k: 'legalBasis', label: 'Fundamento de licitude (art. 6.º)', type: 'select', options: BASIS, req: true },
        { k: 'subjects', label: 'Categorias de titulares' },
        { k: 'dataCategories', label: 'Categorias de dados', span: true },
        { k: 'sensitive', label: 'Dados sensíveis (art. 9.º)', type: 'bool' },
        { k: 'dpiaRequired', label: 'Exige avaliação de impacto (art. 35.º)', type: 'bool' },
        { k: 'retention', label: 'Prazo de conservação' },
        { k: 'processors', label: 'Subcontratantes', span: true },
        { k: 'transfers', label: 'Transferências para fora do EEE' },
        { k: 'security', label: 'Medidas de segurança (art. 32.º)', type: 'textarea' },
      ]}
    />
  );
}

const TOP: Array<[string, string]> = [
  ['costOfEquity', 'Custo do capital próprio (%)'],
  ['costOfDebt', 'Custo da dívida antes de imposto (%)'],
  ['taxRate', 'Taxa de imposto para o NOPAT (%)'],
  ['terminalGrowth', 'Crescimento na perpetuidade (%)'],
  ['evEbitdaMultiple', 'Múltiplo EV/EBITDA do setor'],
  ['projectionYears', 'Anos de projeção (DCF)'],
  ['projectionGrowth', 'Crescimento anual na projeção (%)'],
  ['payoutPct', 'Taxa de distribuição de dividendos (%)'],
  ['depositRate', 'Remuneração dos depósitos (%)'],
];
const GROUPS: Record<string, [string, Record<string, string>]> = {
  benchmarks: [
    '🏁 Referências do setor',
    {
      grossMarginPct: 'Margem bruta (%)',
      ebitdaPct: 'Margem EBITDA (%)',
      netMarginPct: 'Margem líquida (%)',
      roe: 'ROE (%)',
      roa: 'ROA (%)',
      currentRatio: 'Liquidez geral (x)',
      equityRatio: 'Autonomia financeira (%)',
      netDebtToEbitda: 'Dívida líquida / EBITDA (x)',
      dso: 'Prazo de recebimento (dias)',
      dpo: 'Prazo de pagamento (dias)',
      dio: 'Prazo de stocks (dias)',
      staffCostPct: 'Pessoal / vendas (%)',
      revenuePerEmployee: 'Vendas por colaborador (€)',
    },
  ],
  alerts: [
    '🚨 Limites dos alertas',
    {
      netDebtToEbitda: 'Dívida líquida / EBITDA acima de (x)',
      currentRatio: 'Liquidez geral abaixo de (x)',
      overduePct: 'Vencido acima de (% do saldo)',
      customerConcentrationPct: 'Top 5 clientes acima de (%)',
      cashMonths: 'Caixa abaixo de (meses de gastos)',
    },
  ],
  emission: [
    '🌍 Fatores de emissão (kg CO₂e)',
    {
      electricityKwh: 'Eletricidade (por kWh)',
      gasolineL: 'Gasolina (por litro)',
      dieselL: 'Gasóleo (por litro)',
      naturalGasKwh: 'Gás natural (por kWh)',
      lpgKg: 'GPL (por kg)',
      flightKm: 'Viagens de avião (por km)',
    },
  ],
};
export function ExecSettings() {
  const { data } = useEx<Row>('settings');
  const [v, setV] = useState<Row | null>(null);
  const { run, busy } = useAction();
  const refresh = useExRefresh();
  const { can } = useAuth();
  useEffect(() => {
    if (data) setV(JSON.parse(JSON.stringify(data.settings)));
  }, [data]);
  if (!data || !v) return <Loading />;
  const ro = !can('ADMIN');
  const save = () =>
    run(async () => {
      await put('/exec/settings', v);
      refresh();
    }, 'Configuração guardada');
  const inp = (val: unknown, set: (x: string) => void) => <input type="number" step="any" disabled={ro} value={val as number} onChange={(e) => set(e.target.value)} />;
  return (
    <>
      <PageHead title="⚙️ Pressupostos do Executive" sub="Custo do capital, avaliação, referências do setor, limites dos alertas e fatores de emissão">
        {!ro && (
          <>
            <button className="btn" onClick={() => setV(JSON.parse(JSON.stringify(data.defaults)))}>
              Repor valores de referência
            </button>
            <button className="btn primary" disabled={busy} onClick={save}>
              💾 Guardar
            </button>
          </>
        )}
      </PageHead>
      <ChartGrid>
        <Section title="💹 Custo do capital e avaliação">
          <div className="form-grid">
            {TOP.map(([k, l]) => (
              <Field key={k} label={l}>
                {inp(v[k], (x) => setV({ ...v, [k]: x }))}
              </Field>
            ))}
          </div>
        </Section>
        {Object.entries(GROUPS).map(([g, [t, fields]]) => (
          <Section key={g} title={t}>
            <div className="form-grid">
              {Object.entries(fields).map(([k, l]) => (
                <Field key={k} label={l}>
                  {inp(v[g]?.[k], (x) => setV({ ...v, [g]: { ...v[g], [k]: x } }))}
                </Field>
              ))}
            </div>
          </Section>
        ))}
      </ChartGrid>
      <Note>
        Os valores de referência são indicativos (PME de distribuição em Portugal; fatores de emissão médios). Confirme-os com o seu contabilista certificado, com os estudos
        setoriais do Banco de Portugal (Quadros do Setor) e com os fatores publicados pela APA. {ro ? 'Só um administrador pode alterar.' : ''}
      </Note>
    </>
  );
}
