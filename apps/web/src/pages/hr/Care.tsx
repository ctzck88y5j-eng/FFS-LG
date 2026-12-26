import { useState } from 'react';
import { BarList, ChartCard, ChartGrid, fmtEur0, fmtInt, Kpi, KpiGrid } from '../../components/charts';
import { Field, Modal, useAction } from '../../components/ui';
import { post } from '../../lib/api';
import { today } from '../../lib/format';
import { CrudPage, dd, EmpLink, FileBox, money, n1, nn, type Row, St, StatusBtn, useHr, useHrRefresh, year0 } from './common';

// ───────────── bem-estar ─────────────

function enpsOf(rs: Row[]) {
  const v = rs.filter((r) => r.enps != null);
  if (!v.length) return null;
  const pro = v.filter((r) => r.enps >= 9).length;
  const det = v.filter((r) => r.enps <= 6).length;
  return { score: Math.round(((pro - det) / v.length) * 100), n: v.length, pro, det, pas: v.length - pro - det };
}

function SurveyResults({ s }: { s: Row }) {
  const { data = [] } = useHr<Row[]>('/hr/p/surveyResponses', { surveyId: s.id });
  const qs: string[] = Array.isArray(s.questions) ? s.questions : [];
  const e = enpsOf(data);
  const qAvg = qs.map((q, i) => {
    const vals = data.map((r) => (Array.isArray(r.scores) ? Number(r.scores[i]) : NaN)).filter((x) => x > 0);
    return { id: String(i), label: q, value: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0 };
  });
  const depts = [...new Set(data.map((r) => r.department || '—'))].map((d) => {
    const x = enpsOf(data.filter((r) => (r.department || '—') === d));
    return { id: d, label: d, value: x?.score ?? 0, sub: `${x?.n ?? 0} resp.` };
  });
  return (
    <div style={{ marginTop: 12 }}>
      <KpiGrid>
        <Kpi label="Respostas" value={data.length} fmt={fmtInt} />
        <Kpi
          label="eNPS"
          value={e?.score ?? null}
          fmt={fmtInt}
          tone={e && e.score < 0 ? 'bad' : e && e.score >= 20 ? 'good' : undefined}
          sub={e ? `${e.pro} promotores · ${e.pas} neutros · ${e.det} detratores` : undefined}
        />
      </KpiGrid>
      <ChartGrid>
        {qs.length > 0 && (
          <ChartCard title="Média por pergunta (1–5)">
            <BarList items={qAvg} fmt={(v) => n1(v)} showDelta={false} />
          </ChartCard>
        )}
        {depts.length > 1 && (
          <ChartCard title="eNPS por departamento">
            <BarList items={depts} fmt={fmtInt} showDelta={false} />
          </ChartCard>
        )}
      </ChartGrid>
      {data.some((r) => r.comment) && (
        <>
          <h4>Comentários</h4>
          {data
            .filter((r) => r.comment)
            .map((r) => (
              <p key={r.id} className="small">
                “{r.comment}” <span className="muted">— {r.department || 'anónimo'}</span>
              </p>
            ))}
        </>
      )}
    </div>
  );
}

function RespondModal({ s, onClose }: { s: Row; onClose: () => void }) {
  const qs: string[] = Array.isArray(s.questions) ? s.questions : [];
  const [f, setF] = useState<{ enps: number | ''; scores: number[]; department: string; comment: string }>({ enps: '', scores: qs.map(() => 0), department: '', comment: '' });
  const { run, busy } = useAction();
  const refresh = useHrRefresh();
  return (
    <Modal
      title={`Responder: ${s.title}`}
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await post('/hr/p/surveyResponses', { surveyId: s.id, enps: f.enps === '' ? null : f.enps, scores: f.scores, department: f.department, comment: f.comment });
              refresh();
              onClose();
            }, 'Resposta registada (anónima)')
          }
        >
          Enviar
        </button>
      }
    >
      <p className="muted small">As respostas são anónimas: só se guarda o departamento, se o indicar.</p>
      <div className="form-grid">
        <Field label="De 0 a 10, recomendaria a empresa como local de trabalho?" className="span-2">
          <select value={f.enps} onChange={(e) => setF({ ...f, enps: e.target.value === '' ? '' : Number(e.target.value) })}>
            <option value="">—</option>
            {Array.from({ length: 11 }, (_, i) => (
              <option key={i} value={i}>
                {i}
              </option>
            ))}
          </select>
        </Field>
        {qs.map((q, i) => (
          <Field key={i} label={q}>
            <select value={f.scores[i]} onChange={(e) => setF({ ...f, scores: f.scores.map((x, j) => (j === i ? Number(e.target.value) : x)) })}>
              <option value={0}>—</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </Field>
        ))}
        <Field label="Departamento (opcional)">
          <input value={f.department} onChange={(e) => setF({ ...f, department: e.target.value })} />
        </Field>
        <Field label="Comentário" className="span-2">
          <textarea rows={3} value={f.comment} onChange={(e) => setF({ ...f, comment: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

export function Satisfaction() {
  const [resp, setResp] = useState<Row | null>(null);
  return (
    <>
      <CrudPage
        entity="surveys"
        title="😊 Satisfação"
        sub="Inquéritos de clima, pulso e eNPS (anónimos)"
        newLabel="➕ Novo inquérito"
        fields={[
          { k: 'title', label: 'Título', req: true, span: true },
          { k: 'kind', label: 'Tipo', type: 'select', options: { ENPS: 'eNPS', CLIMA: 'Clima organizacional', PULSO: 'Pulso (rápido)' }, req: true },
          { k: 'status', label: 'Estado', type: 'select', options: { ABERTO: 'Aberto', FECHADO: 'Fechado' }, req: true },
          { k: 'openedAt', label: 'Aberto em', type: 'date', req: true, def: today() },
          { k: 'closedAt', label: 'Fecha em', type: 'date' },
          { k: 'questions', label: 'Perguntas (uma por linha, resposta 1–5)', type: 'json', span: true },
        ]}
        rowActions={(s) =>
          s.status === 'ABERTO' && (
            <button className="btn small" onClick={() => setResp(s)}>
              ✍️ Responder
            </button>
          )
        }
        formExtra={(s) => (s ? <SurveyResults s={s} /> : null)}
        columns={[
          { h: 'Aberto', r: (s) => dd(s.openedAt) },
          { h: 'Inquérito', r: (s) => s.title },
          { h: 'Tipo', r: (s) => s.kind },
          { h: 'Respostas', r: (s) => s.responses, num: true },
          { h: 'Estado', r: (s) => <St s={s.status} /> },
        ]}
      />
      {resp && <RespondModal s={resp} onClose={() => setResp(null)} />}
    </>
  );
}

export function Announcements() {
  return (
    <CrudPage
      entity="announcements"
      title="📣 Comunicação interna"
      sub="Avisos e comunicados à equipa; os fixados aparecem primeiro"
      newLabel="➕ Novo comunicado"
      fields={[
        { k: 'title', label: 'Título', req: true, span: true },
        { k: 'body', label: 'Texto', type: 'textarea' },
        { k: 'audience', label: 'Destinatários', hint: 'Todos, um departamento…' },
        { k: 'author', label: 'Autor' },
        { k: 'pinned', label: 'Fixado', type: 'bool' },
        { k: 'expires', label: 'Visível até', type: 'date' },
      ]}
      columns={[
        { h: 'Publicado', r: (a) => dd(a.publishedAt) },
        {
          h: 'Comunicado',
          r: (a) => (
            <>
              {a.pinned && '📌 '}
              <strong>{a.title}</strong>
              <div className="muted small">{String(a.body ?? '').slice(0, 140)}</div>
            </>
          ),
        },
        { h: 'Para', r: (a) => a.audience || 'Todos' },
        { h: 'Autor', r: (a) => a.author },
        { h: 'Até', r: (a) => (a.expires ? dd(a.expires) : '') },
      ]}
    />
  );
}

export function Recognition() {
  const { data: s } = useHr('/hr/intel/settings');
  const values: string[] = s?.rules?.companyValues ?? [];
  return (
    <CrudPage
      entity="recognitions"
      title="🏅 Reconhecimento"
      sub="Elogios entre colegas, ligados aos valores da empresa"
      filters={['employee', 'year']}
      newLabel="➕ Reconhecer"
      summary={(rows) => {
        const m = new Map<string, Row>();
        for (const r of rows) {
          const g = m.get(r.employeeId) ?? { id: r.employeeId, label: r.employeeName, value: 0 };
          g.value += nn(r.points);
          m.set(r.employeeId, g);
        }
        const byVal = values.map((v) => ({ id: v, label: v, value: rows.filter((r) => r.value === v).length }));
        return (
          <ChartGrid>
            <ChartCard title="Pontos por pessoa">
              <BarList items={[...m.values()] as any} fmt={fmtInt} showDelta={false} />
            </ChartCard>
            <ChartCard title="Por valor">
              <BarList items={byVal} fmt={fmtInt} showDelta={false} />
            </ChartCard>
          </ChartGrid>
        );
      }}
      fields={[
        { k: 'employeeId', label: 'Colaborador reconhecido', type: 'emp', req: true },
        { k: 'fromName', label: 'De' },
        { k: 'value', label: 'Valor', type: 'select', options: Object.fromEntries(values.map((v) => [v, v])) },
        { k: 'points', label: 'Pontos', type: 'number', def: 10 },
        { k: 'date', label: 'Data', type: 'date', req: true, def: today() },
        { k: 'message', label: 'Mensagem', type: 'textarea' },
      ]}
      columns={[
        { h: 'Data', r: (r) => dd(r.date) },
        { h: 'Para', r: (r) => <EmpLink id={r.employeeId} name={r.employeeName} /> },
        { h: 'De', r: (r) => r.fromName },
        { h: 'Valor', r: (r) => r.value && <span className="badge green">{r.value}</span> },
        { h: 'Mensagem', r: (r) => r.message },
        { h: 'Pontos', r: (r) => r.points, num: true },
      ]}
    />
  );
}

const SAFETY = {
  ACIDENTE: 'Acidente de trabalho',
  INCIDENTE: 'Incidente / quase acidente',
  EXAME_MEDICO: 'Exame de medicina do trabalho',
  FORMACAO_SST: 'Formação de SST',
  EPI: 'Entrega de EPI',
  AVALIACAO_RISCO: 'Avaliação de riscos',
};
export function Safety() {
  return (
    <CrudPage
      entity="safety"
      title="🦺 Segurança e saúde no trabalho"
      sub="Acidentes, exames de medicina do trabalho (admissão, periódicos e ocasionais), EPI e avaliação de riscos (Lei 102/2009). Acidentes: participação à seguradora em 24 h e, se graves ou mortais, à ACT."
      filters={['employee', 'year', { k: 'kind', label: 'Tipo', options: SAFETY }, { k: 'status', label: 'Estado', options: { ABERTO: 'Aberto', FECHADO: 'Fechado' } }]}
      newLabel="➕ Novo registo"
      summary={(rows) => {
        const y = String(year0());
        const acc = rows.filter((r) => r.kind === 'ACIDENTE' && String(r.date).startsWith(y));
        const overdue = rows.filter((r) => r.nextDate && String(r.nextDate).slice(0, 10) < today() && r.status === 'ABERTO');
        return (
          <KpiGrid>
            <Kpi label="Acidentes no ano" value={acc.length} fmt={fmtInt} tone={acc.length ? 'warn' : 'good'} />
            <Kpi label="Dias perdidos" value={acc.reduce((t, r) => t + nn(r.daysLost), 0)} fmt={fmtInt} />
            <Kpi label="Ações em atraso" value={overdue.length} fmt={fmtInt} tone={overdue.length ? 'bad' : undefined} />
          </KpiGrid>
        );
      }}
      fields={[
        { k: 'kind', label: 'Tipo', type: 'select', options: SAFETY, req: true },
        { k: 'employeeId', label: 'Colaborador', type: 'emp' },
        { k: 'date', label: 'Data', type: 'date', req: true, def: today() },
        { k: 'severity', label: 'Gravidade', type: 'select', options: { '': '—', LEVE: 'Leve', MODERADO: 'Moderado', GRAVE: 'Grave' } },
        { k: 'daysLost', label: 'Dias perdidos', type: 'number' },
        { k: 'nextDate', label: 'Próxima ação / exame', type: 'date' },
        { k: 'status', label: 'Estado', type: 'select', options: { ABERTO: 'Aberto', FECHADO: 'Fechado' }, req: true },
        { k: 'description', label: 'Descrição', type: 'textarea' },
      ]}
      columns={[
        { h: 'Data', r: (r) => dd(r.date) },
        { h: 'Tipo', r: (r) => SAFETY[r.kind as keyof typeof SAFETY] ?? r.kind },
        { h: 'Colaborador', r: (r) => (r.employeeId ? <EmpLink id={r.employeeId} name={r.employeeName} /> : '—') },
        { h: 'Gravidade', r: (r) => r.severity && <St s={r.severity} /> },
        { h: 'Dias perdidos', r: (r) => r.daysLost || '', num: true },
        {
          h: 'Próxima',
          r: (r) => (r.nextDate ? <span className={`badge ${String(r.nextDate).slice(0, 10) < today() && r.status === 'ABERTO' ? 'red' : ''}`}>{dd(r.nextDate)}</span> : ''),
        },
        { h: 'Estado', r: (r) => <St s={r.status} /> },
      ]}
    />
  );
}

// ───────────── despesas e equipamentos ─────────────

const EXP_CAT = {
  REFEICAO: 'Refeição',
  ALOJAMENTO: 'Alojamento',
  TRANSPORTE: 'Transporte',
  COMBUSTIVEL: 'Combustível',
  PORTAGENS: 'Portagens',
  ESTACIONAMENTO: 'Estacionamento',
  KM: 'Quilómetros (viatura própria)',
  MATERIAL: 'Material',
  REPRESENTACAO: 'Representação',
  OUTRO: 'Outro',
};
const EXP_ST = { SUBMETIDA: 'Submetida', APROVADA: 'Aprovada', REJEITADA: 'Rejeitada', PAGA: 'Paga' };
export function Expenses() {
  const { data: s } = useHr('/hr/intel/settings');
  return (
    <CrudPage
      entity="expenses"
      title="🧾 Despesas"
      sub={`Despesas apresentadas pelos colaboradores: submetida → aprovada → paga. Quilómetros a ${money(s?.rules?.kmRate ?? 0.4)}/km.`}
      filters={['employee', 'year', { k: 'status', label: 'Estado', options: EXP_ST }, { k: 'category', label: 'Categoria', options: EXP_CAT }]}
      newLabel="➕ Nova despesa"
      editable={(r) => r.status === 'SUBMETIDA'}
      summary={(rows) => {
        const by = (st: string) => rows.filter((r) => r.status === st).reduce((t, r) => t + nn(r.amount), 0);
        const cats = Object.entries(EXP_CAT)
          .map(([k, label]) => ({ id: k, label, value: rows.filter((r) => r.category === k && r.status !== 'REJEITADA').reduce((t, r) => t + nn(r.amount), 0) }))
          .filter((x) => x.value);
        return (
          <>
            <KpiGrid>
              <Kpi label="Por aprovar" value={by('SUBMETIDA')} fmt={fmtEur0} tone={by('SUBMETIDA') ? 'warn' : undefined} />
              <Kpi label="Aprovadas por pagar" value={by('APROVADA')} fmt={fmtEur0} />
              <Kpi label="Pagas" value={by('PAGA')} fmt={fmtEur0} />
            </KpiGrid>
            {cats.length > 0 && (
              <ChartCard title="Por categoria">
                <BarList items={cats} showDelta={false} />
              </ChartCard>
            )}
          </>
        );
      }}
      fields={[
        { k: 'employeeId', label: 'Colaborador', type: 'emp', req: true },
        { k: 'date', label: 'Data', type: 'date', req: true, def: today() },
        { k: 'category', label: 'Categoria', type: 'select', options: EXP_CAT, req: true },
        { k: 'description', label: 'Descrição', span: true },
        { k: 'km', label: 'Quilómetros (se KM)', type: 'number' },
        { k: 'amount', label: 'Valor (com IVA)', type: 'number', hint: 'Em KM, vazio = km × taxa' },
        { k: 'vat', label: 'IVA incluído', type: 'number' },
      ]}
      formExtra={(r) => (r ? <FileBox entity="expenses" id={r.id} name={r.receiptName} /> : <p className="muted small">Grave para anexar o recibo ou fatura.</p>)}
      rowActions={(r) => (
        <span className="row" style={{ gap: 4 }}>
          {r.status === 'SUBMETIDA' && <StatusBtn entity="expenses" id={r.id} to="APROVADA" label="✓ Aprovar" />}
          {r.status === 'SUBMETIDA' && <StatusBtn entity="expenses" id={r.id} to="REJEITADA" label="✕" cls="small ghost" />}
          {r.status === 'APROVADA' && <StatusBtn entity="expenses" id={r.id} to="PAGA" label="💶 Paga" />}
        </span>
      )}
      columns={[
        { h: 'N.º', r: (r) => r.number },
        { h: 'Data', r: (r) => dd(r.date) },
        { h: 'Colaborador', r: (r) => <EmpLink id={r.employeeId} name={r.employeeName} /> },
        { h: 'Categoria', r: (r) => EXP_CAT[r.category as keyof typeof EXP_CAT] ?? r.category },
        {
          h: 'Descrição',
          r: (r) => (
            <>
              {r.description} {r.hasReceipt && '📎'}
            </>
          ),
        },
        { h: 'Valor', r: (r) => money(r.amount), num: true },
        { h: 'Estado', r: (r) => <St s={r.status} /> },
      ]}
    />
  );
}

const ASSET_KIND = {
  VIATURA: 'Viatura',
  PORTATIL: 'Portátil',
  TELEMOVEL: 'Telemóvel',
  TABLET: 'Tablet',
  CARTAO: 'Cartão (combustível, refeição…)',
  FARDAMENTO: 'Fardamento',
  EPI: 'EPI',
  CHAVE: 'Chave / acesso',
  OUTRO: 'Outro',
};
const ASSET_ST = { DISPONIVEL: 'Disponível', ATRIBUIDO: 'Atribuído', REPARACAO: 'Em reparação', ABATIDO: 'Abatido' };
function assetFields(vehicle: boolean) {
  return [
    ...(vehicle
      ? []
      : [{ k: 'kind', label: 'Tipo', type: 'select' as const, options: Object.fromEntries(Object.entries(ASSET_KIND).filter(([k]) => k !== 'VIATURA')), req: true }]),
    { k: 'description', label: vehicle ? 'Viatura (marca e modelo)' : 'Descrição', req: true, span: true },
    ...(vehicle
      ? [
          { k: 'plate', label: 'Matrícula' },
          { k: 'vehicleId', label: 'Viatura da frota (logística)', type: 'ref' as const, ref: '/vehicles', refLabel: (v: Row) => `${v.plate} ${v.name ?? ''}` },
          { k: 'privateUse', label: 'Uso pessoal (rendimento em espécie)', type: 'bool' as const },
        ]
      : [{ k: 'serial', label: 'N.º de série' }]),
    { k: 'value', label: 'Valor', type: 'number' as const },
    { k: 'employeeId', label: 'Atribuído a', type: 'emp' as const },
    { k: 'assignedAt', label: 'Entregue em', type: 'date' as const },
    { k: 'returnedAt', label: 'Devolvido em', type: 'date' as const },
    { k: 'status', label: 'Estado', type: 'select' as const, options: ASSET_ST, req: true },
    { k: 'notes', label: 'Notas', type: 'textarea' as const },
  ];
}
const assetCols = (vehicle: boolean) => [
  { h: vehicle ? 'Viatura' : 'Equipamento', r: (a: Row) => a.description },
  ...(vehicle
    ? [{ h: 'Matrícula', r: (a: Row) => a.plate || a.vehiclePlate }]
    : [
        { h: 'Tipo', r: (a: Row) => ASSET_KIND[a.kind as keyof typeof ASSET_KIND] ?? a.kind },
        { h: 'N.º série', r: (a: Row) => a.serial },
      ]),
  { h: 'Atribuído a', r: (a: Row) => (a.employeeId ? <EmpLink id={a.employeeId} name={a.employeeName} /> : '—') },
  { h: 'Desde', r: (a: Row) => (a.assignedAt ? dd(a.assignedAt) : '') },
  ...(vehicle ? [{ h: 'Uso pessoal', r: (a: Row) => (a.privateUse ? 'Sim' : '') }] : []),
  { h: 'Valor', r: (a: Row) => money(a.value), num: true },
  {
    h: 'Estado',
    r: (a: Row) => (
      <>
        <St s={a.status} /> {a.employeeActive === false && !a.returnedAt && <span className="badge red">por devolver</span>}
      </>
    ),
  },
];

export function Vehicles() {
  return (
    <CrudPage
      entity="assets"
      title="🚗 Viaturas"
      sub="Viaturas atribuídas aos colaboradores. O uso pessoal é rendimento em espécie (IRS categoria A, art. 2.º CIRS) — 0,75% do custo de aquisição por mês."
      params={{ kind: 'VIATURA' }}
      filters={['q']}
      newLabel="➕ Nova viatura"
      fields={[...assetFields(true), { k: 'kind', label: 'Tipo', type: 'select', options: { VIATURA: 'Viatura' }, def: 'VIATURA' }]}
      columns={assetCols(true)}
    />
  );
}

export const DAMAGE_KIND = {
  VIATURA: 'Viatura',
  TELEMOVEL: 'Telemóvel',
  IMPRESSORA: 'Impressora',
  TABLET: 'Tablet',
  PORTATIL: 'Portátil / computador',
  MAQUINA: 'Máquina / empilhador',
  OUTRO: 'Outro equipamento',
};
export const DAMAGE_FAULT = { A_APURAR: 'A apurar', CULPA: 'Com culpa', SEM_CULPA: 'Sem culpa' };
/** Danos e acidentes com bens da empresa, por colaborador (indicador para a avaliação) */
export function Damages() {
  return (
    <CrudPage
      entity="damages"
      title="💥 Danos e acidentes com bens da empresa"
      sub="Acidentes com viaturas e danos em telemóveis, impressoras, tablets e outros equipamentos — ficam na ficha do colaborador como indicador para a avaliação"
      filters={['employee', 'year', { k: 'kind', label: 'Bem', options: DAMAGE_KIND }, { k: 'fault', label: 'Culpa', options: DAMAGE_FAULT }]}
      newLabel="➕ Registar dano / acidente"
      summary={(rows) => (
        <KpiGrid>
          <Kpi label="Ocorrências" value={rows.length} fmt={fmtInt} />
          <Kpi label="Com culpa" value={rows.filter((r) => r.fault === 'CULPA').length} fmt={fmtInt} />
          <Kpi label="Custo" value={rows.reduce((t, r) => t + nn(r.cost), 0)} />
          <Kpi label="Custo líquido (sem seguro)" value={rows.reduce((t, r) => t + nn(r.cost) - nn(r.insurance), 0)} />
        </KpiGrid>
      )}
      fields={[
        { k: 'employeeId', label: 'Colaborador', type: 'emp', req: true },
        { k: 'date', label: 'Data', type: 'date', req: true, def: today() },
        { k: 'kind', label: 'Bem', type: 'select', options: DAMAGE_KIND, req: true },
        { k: 'vehicleId', label: 'Viatura da frota', type: 'ref', ref: '/vehicles', refLabel: (v: Row) => `${v.plate} ${v.name ?? ''}` },
        { k: 'assetId', label: 'Equipamento registado', type: 'ref', ref: 'assets', refLabel: (a: Row) => `${a.description}${a.serial ? ` · ${a.serial}` : ''}` },
        { k: 'description', label: 'O que aconteceu', req: true, span: true },
        { k: 'cost', label: 'Custo da reparação / prejuízo', type: 'number' },
        { k: 'insurance', label: 'Pago pelo seguro', type: 'number' },
        { k: 'fault', label: 'Culpa do colaborador', type: 'select', options: DAMAGE_FAULT, req: true },
        { k: 'status', label: 'Estado', type: 'select', options: { ABERTO: 'Aberto', RESOLVIDO: 'Resolvido' }, req: true },
        { k: 'notes', label: 'Notas', type: 'textarea' },
      ]}
      columns={[
        { h: 'Data', r: (r) => dd(r.date) },
        { h: 'Colaborador', r: (r) => <EmpLink id={r.employeeId} name={r.employeeName} /> },
        { h: 'Bem', r: (r) => `${DAMAGE_KIND[r.kind as keyof typeof DAMAGE_KIND] ?? r.kind}${r.vehiclePlate ? ` ${r.vehiclePlate}` : r.assetName ? ` · ${r.assetName}` : ''}` },
        { h: 'O que aconteceu', r: (r) => r.description },
        { h: 'Custo', r: (r) => money(r.cost), num: true },
        { h: 'Seguro', r: (r) => money(r.insurance), num: true },
        { h: 'Culpa', r: (r) => DAMAGE_FAULT[r.fault as keyof typeof DAMAGE_FAULT] ?? r.fault },
        { h: 'Estado', r: (r) => <St s={r.status} /> },
      ]}
    />
  );
}

export function Equipment() {
  return (
    <CrudPage
      entity="assets"
      title="💻 Equipamentos"
      sub="Portáteis, telemóveis, cartões, fardamento e EPI entregues — com devolução registada na saída"
      params={{ kind: 'PORTATIL,TELEMOVEL,TABLET,CARTAO,FARDAMENTO,EPI,CHAVE,OUTRO' }}
      filters={['employee', { k: 'status', label: 'Estado', options: ASSET_ST }, 'q']}
      newLabel="➕ Novo equipamento"
      fields={assetFields(false)}
      columns={assetCols(false)}
    />
  );
}

const TR_ST = { PEDIDO: 'Pedido', APROVADO: 'Aprovado', REJEITADO: 'Rejeitado', PAGO: 'Pago' };
export function TravelAllowances() {
  const { data: s } = useHr('/hr/intel/settings');
  const r0 = s?.rules ?? {};
  return (
    <CrudPage
      entity="travel"
      title="✈️ Ajudas de custo"
      sub={`Deslocações em serviço: ajudas de custo diárias (nacional ${money(r0.travelDailyNational)}, estrangeiro ${money(r0.travelDailyIntl)}) e km em viatura própria (${money(r0.kmRate)}/km). Isentas de IRS e TSU até aos limites legais; aprovadas entram no processamento do mês.`}
      filters={['employee', 'year', { k: 'status', label: 'Estado', options: TR_ST }]}
      newLabel="➕ Nova deslocação"
      editable={(r) => r.status === 'PEDIDO'}
      summary={(rows) => {
        const y = String(year0());
        const ry = rows.filter((r) => String(r.startDate).startsWith(y) && r.status !== 'REJEITADO');
        return (
          <KpiGrid>
            <Kpi label="Deslocações no ano" value={ry.length} fmt={fmtInt} />
            <Kpi label="Ajudas de custo" value={ry.reduce((t, r) => t + nn(r.allowance), 0)} fmt={fmtEur0} />
            <Kpi label="Quilómetros" value={ry.reduce((t, r) => t + nn(r.kmAmount), 0)} fmt={fmtEur0} sub={`${fmtInt(ry.reduce((t, r) => t + nn(r.km), 0))} km`} />
            <Kpi label="Por aprovar" value={rows.filter((r) => r.status === 'PEDIDO').length} fmt={fmtInt} />
          </KpiGrid>
        );
      }}
      fields={[
        { k: 'employeeId', label: 'Colaborador', type: 'emp', req: true },
        { k: 'purpose', label: 'Motivo', span: true },
        { k: 'destination', label: 'Destino' },
        { k: 'international', label: 'No estrangeiro', type: 'bool' },
        { k: 'startDate', label: 'Partida', type: 'date', req: true, def: today() },
        { k: 'endDate', label: 'Regresso', type: 'date', req: true, def: today() },
        { k: 'days', label: 'Dias (vazio = calcular)', type: 'number' },
        { k: 'dailyRate', label: 'Valor diário (vazio = regra)', type: 'number' },
        { k: 'km', label: 'Km em viatura própria', type: 'number' },
        { k: 'kmRate', label: '€/km (vazio = regra)', type: 'number' },
        { k: 'notes', label: 'Notas', type: 'textarea' },
      ]}
      rowActions={(r) => (
        <span className="row" style={{ gap: 4 }}>
          {r.status === 'PEDIDO' && <StatusBtn entity="travel" id={r.id} to="APROVADO" label="✓ Aprovar" />}
          {r.status === 'PEDIDO' && <StatusBtn entity="travel" id={r.id} to="REJEITADO" label="✕" cls="small ghost" />}
          {r.status === 'APROVADO' && !r.payrollRunId && <StatusBtn entity="travel" id={r.id} to="PAGO" label="💶 Pago à parte" />}
        </span>
      )}
      columns={[
        { h: 'N.º', r: (r) => r.number },
        { h: 'Colaborador', r: (r) => <EmpLink id={r.employeeId} name={r.employeeName} /> },
        {
          h: 'Destino',
          r: (r) => (
            <>
              {r.destination} {r.international && <span className="badge">estrangeiro</span>}
            </>
          ),
        },
        { h: 'Datas', r: (r) => `${dd(r.startDate)} – ${dd(r.endDate)}` },
        { h: 'Dias', r: (r) => n1(r.days), num: true },
        { h: 'Ajudas', r: (r) => money(r.allowance), num: true },
        { h: 'Km', r: (r) => money(r.kmAmount), num: true },
        {
          h: 'Estado',
          r: (r) => (
            <>
              {<St s={r.status} />} {r.payrollRunId && <span className="badge green">no recibo</span>}
            </>
          ),
        },
      ]}
    />
  );
}
