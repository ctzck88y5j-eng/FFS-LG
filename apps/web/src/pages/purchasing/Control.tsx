import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { fmtInt, Kpi, KpiGrid } from '../../components/charts';
import { Badge, DataTable, Field, Loading, PageHead, useAction } from '../../components/ui';
import { post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { dmy, dmyhm, eur } from '../../lib/format';
import { n, Note, useFin, usePeriod } from '../finance/common';

// ───────────── Compras por aprovar ─────────────

export function Approvals() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { data: d } = useFin('/purchasing/approvals');
  const decide = (r: any, decision: 'A' | 'R') =>
    run(
      async () => {
        const note = decision === 'R' ? prompt('Motivo da recusa:', '') : '';
        if (note === null) return;
        await post(`/purchasing/orders/${r.id}/approve`, { decision, note });
        qc.invalidateQueries();
      },
      decision === 'A' ? 'Encomenda aprovada' : 'Encomenda recusada',
    );
  if (!d) return <Loading />;
  return (
    <>
      <PageHead
        title="🖊️ Compras por aprovar"
        sub={
          d.enabled
            ? `Encomendas acima de ${eur(d.threshold)} (ou do limite de quem as cria) ficam à espera de aprovação antes de poderem ser enviadas e recebidas`
            : 'A aprovação de encomendas está desligada nas políticas de compra'
        }
      >
        <Link className="btn" to="/compras/aprovacoes/limites">
          Limites de autorização
        </Link>
      </PageHead>
      <KpiGrid>
        <Kpi label="Por aprovar" value={d.pending.length} fmt={fmtInt} tone={d.pending.length ? 'warn' : 'good'} />
        <Kpi label="Valor por aprovar" value={d.pending.reduce((a: number, r: any) => a + n(r.grossTotal), 0)} />
        <Kpi label="O meu limite" value={d.myLimit} sub={d.myLimit == null ? 'sem limite' : undefined} />
      </KpiGrid>
      <DataTable
        rows={d.pending}
        empty="Não há encomendas por aprovar."
        onRow={(r: any) => nav(`/compras/documentos/${r.id}`)}
        columns={[
          { h: 'Encomenda', r: (r: any) => r.fullNumber },
          { h: 'Data', r: (r: any) => dmy(r.date) },
          { h: 'Fornecedor', r: (r: any) => r.supplierName },
          { h: 'Criada por', r: (r: any) => r.createdBy ?? '—' },
          { h: 'Linhas', r: (r: any) => r.lines, num: true },
          { h: 'Total', r: (r: any) => <strong>{eur(r.grossTotal)}</strong>, num: true },
          {
            h: '',
            r: (r: any) =>
              can('MANAGER') && r.canApprove ? (
                <span className="row" style={{ gap: 4 }}>
                  <button
                    className="btn small primary"
                    disabled={busy}
                    onClick={(e) => {
                      e.stopPropagation();
                      decide(r, 'A');
                    }}
                  >
                    Aprovar
                  </button>
                  <button
                    className="btn small danger"
                    disabled={busy}
                    onClick={(e) => {
                      e.stopPropagation();
                      decide(r, 'R');
                    }}
                  >
                    Recusar
                  </button>
                </span>
              ) : (
                <span className="muted small">acima do seu limite</span>
              ),
          },
        ]}
      />
      <h3>Decisões recentes</h3>
      <DataTable
        rows={d.recent}
        empty="Sem decisões."
        onRow={(r: any) => nav(`/compras/documentos/${r.id}`)}
        columns={[
          { h: 'Encomenda', r: (r: any) => r.fullNumber },
          { h: 'Fornecedor', r: (r: any) => r.supplierName },
          { h: 'Total', r: (r: any) => eur(r.grossTotal), num: true },
          { h: 'Decisão', r: (r: any) => (r.approvalStatus === 'A' ? <Badge color="green" label="Aprovada" /> : <Badge color="red" label="Recusada" />) },
          { h: 'Por', r: (r: any) => r.approvedBy ?? '—' },
          { h: 'Quando', r: (r: any) => dmyhm(r.approvedAt) },
          { h: 'Nota', r: (r: any) => r.approvalNote || '—' },
        ]}
      />
    </>
  );
}

// ───────────── Configurações (políticas, automatismos, tipos, limites) ─────────────

function useSettings() {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data } = useFin('/purchasing/settings');
  const save = (body: Record<string, unknown>) =>
    run(async () => {
      await put('/purchasing/settings', body);
      qc.invalidateQueries();
    }, 'Configuração guardada');
  return { data, save, busy };
}

const ROLE: Record<string, string> = { ADMIN: 'Administrador', MANAGER: 'Gestor', USER: 'Utilizador' };

export function ApprovalLimits() {
  const { can } = useAuth();
  const { data: s, save, busy } = useSettings();
  const [limits, setLimits] = useState<Record<string, string>>({});
  useEffect(() => s && setLimits(Object.fromEntries(s.users.map((u: any) => [u.id, u.limit ?? '']))), [s]);
  if (!s) return <Loading />;
  const th = n(s.policies.approvalThreshold);
  return (
    <>
      <PageHead title="🔐 Limites de autorização" sub="Até que valor (com IVA) cada utilizador pode encomendar sem aprovação e aprovar encomendas de outros">
        {can('MANAGER') && (
          <button
            className="btn primary"
            disabled={busy}
            onClick={() =>
              save({
                approvalLimits: Object.entries(limits)
                  .filter(([, v]) => v !== '' && v != null)
                  .map(([userId, limit]) => ({ userId, limit: String(n(limit)) })),
              })
            }
          >
            Guardar
          </button>
        )}
      </PageHead>
      {!s.policies.approvalEnabled && (
        <div className="alert warn">
          A aprovação de encomendas está desligada. Ligue-a em <Link to="/compras/configuracoes/politicas">Políticas de compra</Link>.
        </div>
      )}
      <Note>
        Sem limite próprio: administradores não têm limite, gestores podem até 4 × o valor de aprovação ({eur(th * 4)}) e os restantes utilizadores precisam sempre de aprovação
        acima de {eur(th)}.
      </Note>
      <DataTable
        rows={s.users}
        columns={[
          { h: 'Utilizador', r: (u: any) => u.name },
          { h: 'Email', r: (u: any) => u.email },
          { h: 'Perfil', r: (u: any) => ROLE[u.role] ?? u.role },
          {
            h: 'Limite próprio (€)',
            r: (u: any) => (
              <input
                inputMode="decimal"
                style={{ width: 120 }}
                value={limits[u.id] ?? ''}
                placeholder="predefinido"
                disabled={!can('MANAGER')}
                onChange={(e) => setLimits({ ...limits, [u.id]: e.target.value })}
              />
            ),
          },
          { h: 'Limite efetivo', r: (u: any) => (u.effective == null ? 'Sem limite' : eur(u.effective)), num: true },
        ]}
      />
    </>
  );
}

const POLICIES: Array<{ k: string; label: string; hint: string; type: 'bool' | 'num' }> = [
  { k: 'approvalEnabled', label: 'Exigir aprovação de encomendas', hint: 'Encomendas acima do valor de aprovação ficam por aprovar', type: 'bool' },
  { k: 'approvalThreshold', label: 'Valor de aprovação (€, com IVA)', hint: 'Acima deste valor a encomenda precisa de aprovação', type: 'num' },
  { k: 'requireOrderForInvoice', label: 'Exigir encomenda para faturas', hint: 'Faturas sem encomenda/receção ficam marcadas na conferência', type: 'bool' },
  { k: 'priceTolerancePct', label: 'Tolerância de preço na conferência (%)', hint: 'Diferenças de preço até esta percentagem são aceites', type: 'num' },
  { k: 'qtyTolerancePct', label: 'Tolerância de quantidade (%)', hint: 'Diferenças de quantidade até esta percentagem são aceites', type: 'num' },
  { k: 'lateOrderDays', label: 'Encomenda em atraso após (dias)', hint: 'Dias de folga sobre a entrega prevista antes de alertar', type: 'num' },
  { k: 'priceIncreaseAlertPct', label: 'Alerta de subida de preço (%)', hint: 'Alerta quando o último preço sobe mais do que isto', type: 'num' },
  { k: 'rfqDays', label: 'Prazo de resposta a cotações (dias)', hint: 'Prazo predefinido dos pedidos de cotação', type: 'num' },
  { k: 'contractNoticeDays', label: 'Aviso de fim de contrato (dias)', hint: 'Alerta quando faltam estes dias para o fim', type: 'num' },
];

export function PurchasePolicies() {
  const { can } = useAuth();
  const { data: s, save, busy } = useSettings();
  const [p, setP] = useState<Record<string, any> | null>(null);
  useEffect(() => s && setP(s.policies), [s]);
  if (!s || !p) return <Loading />;
  return (
    <>
      <PageHead title="📐 Políticas de compra" sub="Regras de aprovação, conferência e alertas aplicadas a todas as compras da empresa">
        {can('MANAGER') && (
          <>
            <button className="btn" onClick={() => setP(s.defaults.policies)}>
              Repor predefinições
            </button>
            <button
              className="btn primary"
              disabled={busy}
              onClick={() => save({ policies: Object.fromEntries(POLICIES.map(({ k, type }) => [k, type === 'bool' ? !!p[k] : String(n(p[k]))])) })}
            >
              Guardar
            </button>
          </>
        )}
      </PageHead>
      <div className="card">
        {POLICIES.map(({ k, label, hint, type }) => (
          <div key={k} className="row" style={{ gap: 12, padding: '10px 0', borderBottom: '1px solid var(--border)', alignItems: 'center' }}>
            <div style={{ flex: 1 }}>
              <strong>{label}</strong>
              <div className="muted small">{hint}</div>
            </div>
            {type === 'bool' ? (
              <input type="checkbox" checked={!!p[k]} disabled={!can('MANAGER')} onChange={(e) => setP({ ...p, [k]: e.target.checked })} />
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
  ['ncOnReceptionDifferences', 'Criar não conformidades nas receções com diferenças', 'Quando a quantidade recebida difere da guia ou da encomenda'],
  ['updateCatalogFromInvoices', 'Atualizar o catálogo com os preços das faturas', 'O preço e o desconto da última fatura passam a ser o preço do fornecedor'],
  ['applyCatalogPrices', 'Propor os preços do catálogo nos documentos', 'As linhas novas de encomendas e faturas usam o preço e o desconto do catálogo'],
  ['autoCheckInvoices', 'Conferir automaticamente faturas sem diferenças', 'Faturas que coincidem com a encomenda/receção ficam logo conferidas'],
  ['markOrdersSent', 'Marcar encomendas como enviadas ao criar', 'Se as envia logo ao fornecedor (email ou portal), poupa um passo'],
  ['approveWithinUserLimit', 'Aprovar automaticamente dentro do limite de quem cria', 'Gestores e administradores não precisam de aprovar as próprias encomendas dentro do limite'],
];

export function PurchaseAutomations() {
  const { can } = useAuth();
  const { data: s, save, busy } = useSettings();
  const [a, setA] = useState<Record<string, boolean> | null>(null);
  useEffect(() => s && setA(s.automations), [s]);
  if (!s || !a) return <Loading />;
  return (
    <>
      <PageHead title="⚙️ Automatismos" sub="Tarefas que o programa faz sozinho durante as compras">
        {can('MANAGER') && (
          <button className="btn primary" disabled={busy} onClick={() => save({ automations: a })}>
            Guardar
          </button>
        )}
      </PageHead>
      <div className="card">
        {AUTOMATIONS.map(([k, label, hint]) => (
          <label key={k} className="row" style={{ gap: 12, padding: '10px 0', borderBottom: '1px solid var(--border)', alignItems: 'center', cursor: 'pointer' }}>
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

export function PurchaseDocTypes() {
  const { can } = useAuth();
  const { data: s, save, busy } = useSettings();
  const [t, setT] = useState<Record<string, { enabled: boolean; requireFile: boolean }> | null>(null);
  useEffect(() => s && setT(s.types), [s]);
  if (!s || !t) return <Loading />;
  return (
    <>
      <PageHead title="🗂️ Tipos de documentos" sub="Documentos de compra disponíveis, o efeito no stock e na conta do fornecedor, e se exigem o PDF do fornecedor anexado">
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
          { h: 'Stock', r: (d: any) => d.stock },
          { h: 'Conta corrente', r: (d: any) => d.payable },
          { h: 'Emitidos', r: (d: any) => fmtInt(d.count), num: true },
          { h: 'Último', r: (d: any) => (d.last ? dmy(d.last) : '—') },
          {
            h: 'Ativo',
            r: (d: any) => (
              <input
                type="checkbox"
                checked={t[d.code]?.enabled ?? true}
                disabled={!can('MANAGER')}
                onChange={(e) => setT({ ...t, [d.code]: { ...t[d.code], enabled: e.target.checked } })}
              />
            ),
          },
          {
            h: 'Exige anexo',
            r: (d: any) => (
              <input
                type="checkbox"
                checked={t[d.code]?.requireFile ?? false}
                disabled={!can('MANAGER')}
                onChange={(e) => setT({ ...t, [d.code]: { ...t[d.code], requireFile: e.target.checked } })}
              />
            ),
          },
        ]}
      />
      <p className="muted small">
        A fatura-recibo (VFR) regista a fatura e o pagamento de uma só vez; a nota de débito (VND) acrescenta valor a uma fatura; a devolução (VDF) tira o stock e fica por creditar
        até chegar a nota de crédito.
      </p>
    </>
  );
}

// ───────────── Auditoria ─────────────

const ACTIONS: Record<string, string> = {
  CREATE: 'Criação',
  ISSUE: 'Emissão',
  UPDATE: 'Alteração',
  CANCEL: 'Anulação',
  DELETE: 'Eliminação',
  APPROVE: 'Aprovação',
  REJECT: 'Recusa',
  STAGE: 'Seguimento',
  CHECK: 'Conferência',
  UNCHECK: 'Conferência anulada',
  AWARD: 'Adjudicação',
};
const ENTITY: Record<string, string> = {
  purchase: 'Documento',
  supplier: 'Fornecedor',
  supplier_payment: 'Pagamento',
  supplier_catalog: 'Catálogo',
  supplier_evaluation: 'Avaliação',
  purchase_rfq: 'Cotação',
  purchase_contract: 'Contrato',
  purchase_issue: 'NC / reclamação',
  purchase_settings: 'Configuração',
  target: 'Objetivo',
};
const ACTION_COLOR: Record<string, string> = { CANCEL: 'red', DELETE: 'red', REJECT: 'red', APPROVE: 'green', CHECK: 'green', ISSUE: 'blue', CREATE: 'blue' };

export function PurchaseAudit() {
  const nav = useNavigate();
  const p = usePeriod(new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10));
  const [q, setQ] = useState('');
  const [action, setAction] = useState('');
  const { data } = useFin('/purchasing/audit', { from: p.from, to: p.to, q: q || undefined, action: action || undefined });
  const rows: any[] | undefined = data;
  return (
    <>
      <PageHead title="🕵️ Auditoria de compras" sub="Quem criou, alterou, aprovou, conferiu ou anulou cada documento, fornecedor, preço, contrato e configuração de compras" />
      {p.bar}
      <div className="card row" style={{ marginBottom: 12, gap: 12, flexWrap: 'wrap' }}>
        <Field label="Pesquisar">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="documento, fornecedor ou utilizador" />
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
      {rows && (
        <KpiGrid>
          <Kpi label="Registos" value={rows.length} fmt={fmtInt} />
          <Kpi
            label="Anulações e eliminações"
            value={rows.filter((r) => ['CANCEL', 'DELETE'].includes(r.action)).length}
            fmt={fmtInt}
            tone={rows.some((r) => r.action === 'CANCEL') ? 'warn' : undefined}
          />
          <Kpi label="Aprovações / recusas" value={rows.filter((r) => ['APPROVE', 'REJECT'].includes(r.action)).length} fmt={fmtInt} />
          <Kpi label="Utilizadores" value={new Set(rows.map((r) => r.userName)).size} fmt={fmtInt} />
        </KpiGrid>
      )}
      <DataTable
        rows={rows}
        empty="Sem registos no período."
        onRow={(r: any) => r.entity === 'purchase' && nav(`/compras/documentos/${r.entityId}`)}
        columns={[
          { h: 'Quando', r: (r: any) => dmyhm(r.createdAt) },
          { h: 'Utilizador', r: (r: any) => r.userName ?? '—' },
          { h: 'Ação', r: (r: any) => <Badge color={ACTION_COLOR[r.action] ?? ''} label={ACTIONS[r.action] ?? r.action} /> },
          { h: 'Objeto', r: (r: any) => ENTITY[r.entity] ?? r.entity },
          { h: 'Referência', r: (r: any) => r.ref ?? '—' },
          { h: 'Fornecedor', r: (r: any) => r.supplier ?? '—' },
          {
            h: 'Detalhe',
            r: (r: any) => (
              <span className="small muted">
                {[r.data?.grossTotal != null ? eur(r.data.grossTotal) : '', r.data?.note, r.data?.reason, r.data?.stage, r.data?.status].filter(Boolean).join(' · ') || ''}
              </span>
            ),
          },
        ]}
      />
    </>
  );
}
