import { useEffect, useState } from 'react';
import { DataTable, Field, Loading, PageHead, useAction } from '../../components/ui';
import { put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { hm, useWms, useWmsRefresh } from './common';

type Section = 'rules' | 'picking' | 'putaway' | 'automations' | 'audit' | 'integrations';

const TITLES: Record<Section, [string, string]> = {
  rules: ['📐 Regras operacionais', 'Rotação, validades, quarentena, contagens, tolerâncias, cais, turnos e custos fixos do armazém'],
  picking: ['🛒 Estratégias de picking', 'Estratégia por omissão, tamanho dos lotes, janela das ondas e percurso'],
  putaway: ['📥 Estratégias de arrumação', 'Como o sistema sugere a posição: fixa, junto do mesmo artigo, próxima livre ou por classe ABC'],
  automations: ['⚡ Automatismos', 'Tarefas e alertas que o WMS cria sozinho'],
  audit: ['🔐 Permissões e auditoria', 'Quem pode fazer o quê e o registo das alterações feitas no WMS'],
  integrations: ['🔌 Integrações', 'Leitores, balanças, impressoras de etiquetas, EDI, transportadores e comunicação à AT'],
};

const LABELS: Record<string, string> = {
  rotation: 'Rotação por omissão',
  expiryAlertDays: 'Alerta de validade (dias antes)',
  minShelfLifeDaysOnShip: 'Validade mínima na expedição (dias)',
  quarantineOnReceipt: 'Quarentena obrigatória na receção',
  blindCounts: 'Contagens cegas por omissão',
  weightTolerancePct: 'Tolerância de peso no packing (%)',
  replenishAtPct: 'Repor o picking abaixo de (% do máximo)',
  countApprovalValue: 'Aprovação do gestor acima de (€ de diferenças)',
  maxDockMinutes: 'Tempo máximo no cais (min)',
  strategy: 'Estratégia',
  batchMaxOrders: 'Máximo de encomendas por lote',
  waveWindowHours: 'Janela da onda (horas)',
  pathMode: 'Percurso',
  confirmByScan: 'Confirmar com leitura de código',
  pickFromPickingZoneFirst: 'Tirar primeiro da zona de picking',
  fallback: 'Alternativa',
  mixLots: 'Permitir lotes diferentes na mesma posição',
  mixProducts: 'Permitir artigos diferentes na mesma posição',
  abcByZone: 'Respeitar a classe ABC das zonas',
  putawayTasksOnReceipt: 'Criar tarefas de arrumação ao dar entrada',
  replenishmentTasks: 'Criar tarefas de reposição do picking',
  autoAssignTasks: 'Distribuir tarefas pelos operadores do turno',
  cycleCountPlan: 'Plano de inventário rotativo',
  expiryAlerts: 'Alertas de validade',
  quarantineDamaged: 'Danificados vão para quarentena',
  shipmentFromRoute: 'Criar a carga a partir do mapa de entregas',
  monthlyRent: 'Renda / instalações (€/mês)',
  monthlyStaff: 'Pessoal fixo (€/mês)',
  monthlyEquipment: 'Equipamentos (€/mês)',
  monthlyPackaging: 'Embalagem (€/mês)',
  monthlyEnergy: 'Energia (€/mês)',
  monthlyOther: 'Outros (€/mês)',
  areaM2: 'Área do armazém (m²)',
  scanners: 'Leitores de códigos / terminais',
  scales: 'Balanças ligadas',
  labelPrinter: 'Impressora de etiquetas',
  edi: 'EDI com clientes e fornecedores',
  carrierApi: 'Ligação aos transportadores',
  atTransport: 'Comunicação de documentos de transporte à AT',
};
const OPT_LABELS: Record<string, string> = {
  FEFO: 'FEFO (primeiro a expirar)',
  FIFO: 'FIFO (primeiro a entrar)',
  LIFO: 'LIFO (último a entrar)',
  INDIVIDUAL: 'Individual',
  LOTE: 'Por lotes',
  ZONA: 'Por zonas',
  ONDA: 'Por ondas',
  ROTA: 'Por rota',
  SERPENTINA: 'Serpentina',
  CORREDOR: 'Corredor a corredor',
  SEQUENCIA: 'Ordem das posições',
  FIXA: 'Posição fixa do artigo',
  MESMO_ARTIGO: 'Junto do mesmo artigo',
  PROXIMA_LIVRE: 'Próxima livre',
  ABC: 'Por classe ABC',
  PDF: 'PDF (qualquer impressora)',
  ZPL: 'Zebra (ZPL)',
  NENHUMA: 'Nenhuma',
};

function Fields({
  group,
  value,
  onChange,
  options,
  disabled,
}: {
  group: string;
  value: Record<string, any>;
  onChange: (v: Record<string, any>) => void;
  options: Record<string, string[]>;
  disabled: boolean;
}) {
  return (
    <div className="form-grid">
      {Object.entries(value).map(([k, v]) => {
        const opts = options[`${group}.${k}`];
        if (opts)
          return (
            <Field key={k} label={LABELS[k] ?? k}>
              <select disabled={disabled} value={v} onChange={(e) => onChange({ ...value, [k]: e.target.value })}>
                {opts.map((o) => (
                  <option key={o} value={o}>
                    {OPT_LABELS[o] ?? o}
                  </option>
                ))}
              </select>
            </Field>
          );
        if (typeof v === 'boolean')
          return (
            <label key={k} className="field check">
              <input type="checkbox" disabled={disabled} checked={v} onChange={(e) => onChange({ ...value, [k]: e.target.checked })} /> {LABELS[k] ?? k}
            </label>
          );
        if (v && typeof v === 'object')
          return (
            <Field key={k} label={k === 'cycleDays' ? 'Inventário rotativo: dias entre contagens (A / B / C)' : k}>
              <div className="row" style={{ gap: 6 }}>
                {Object.entries(v).map(([kk, vv]) => (
                  <input
                    key={kk}
                    disabled={disabled}
                    style={{ width: 60 }}
                    inputMode="numeric"
                    value={String(vv)}
                    title={kk}
                    onChange={(e) => onChange({ ...value, [k]: { ...v, [kk]: e.target.value } })}
                  />
                ))}
              </div>
            </Field>
          );
        return (
          <Field key={k} label={LABELS[k] ?? k}>
            <input disabled={disabled} inputMode="decimal" value={String(v ?? '')} onChange={(e) => onChange({ ...value, [k]: e.target.value })} />
          </Field>
        );
      })}
    </div>
  );
}

export function WmsSettings({ section }: { section: Section }) {
  const { can } = useAuth();
  const { data } = useWms('/wms/settings');
  const [s, setS] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  useEffect(() => {
    if (data) setS(JSON.parse(JSON.stringify(data)));
  }, [data]);
  const [title, sub] = TITLES[section];
  if (!s) return <Loading />;
  const ro = !can('MANAGER');
  const save = (body: any) =>
    run(async () => {
      await put('/wms/settings', body);
      refresh();
    }, 'Configuração guardada');
  const groups: Record<Section, string[]> = {
    rules: ['rules', 'costs'],
    picking: ['picking'],
    putaway: ['putaway'],
    automations: ['automations'],
    integrations: ['integrations'],
    audit: [],
  };
  const NAMES: Record<string, string> = { rules: 'Regras', costs: 'Custos fixos do armazém (para os custos logísticos)' };
  return (
    <>
      <PageHead title={title} sub={sub}>
        {!ro && section !== 'audit' && (
          <button
            className="btn primary"
            disabled={busy}
            onClick={() => save({ ...Object.fromEntries(groups[section].map((g) => [g, s[g]])), ...(section === 'rules' ? { shifts: s.shifts } : {}) })}
          >
            Guardar
          </button>
        )}
      </PageHead>
      {groups[section].map((g) => (
        <div key={g} className="card" style={{ marginBottom: 16 }}>
          {groups[section].length > 1 && <h3 style={{ marginTop: 0 }}>{NAMES[g] ?? g}</h3>}
          <Fields group={g} value={s[g]} options={s.options} disabled={ro} onChange={(v) => setS({ ...s, [g]: v })} />
        </div>
      ))}
      {section === 'rules' && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h3 style={{ marginTop: 0 }}>Turnos</h3>
          {s.shifts.map((sh: any, i: number) => (
            <div key={i} className="row" style={{ gap: 8, marginBottom: 6 }}>
              <input
                disabled={ro}
                style={{ width: 90 }}
                value={sh.code}
                onChange={(e) => setS({ ...s, shifts: s.shifts.map((x: any, j: number) => (j === i ? { ...x, code: e.target.value.toUpperCase() } : x)) })}
              />
              <input
                disabled={ro}
                style={{ width: 140 }}
                value={sh.name}
                onChange={(e) => setS({ ...s, shifts: s.shifts.map((x: any, j: number) => (j === i ? { ...x, name: e.target.value } : x)) })}
              />
              <input
                disabled={ro}
                type="time"
                value={sh.start}
                onChange={(e) => setS({ ...s, shifts: s.shifts.map((x: any, j: number) => (j === i ? { ...x, start: e.target.value } : x)) })}
              />
              <input
                disabled={ro}
                type="time"
                value={sh.end}
                onChange={(e) => setS({ ...s, shifts: s.shifts.map((x: any, j: number) => (j === i ? { ...x, end: e.target.value } : x)) })}
              />
              {!ro && (
                <button className="btn small" onClick={() => setS({ ...s, shifts: s.shifts.filter((_: any, j: number) => j !== i) })}>
                  ✕
                </button>
              )}
            </div>
          ))}
          {!ro && (
            <button className="btn small" onClick={() => setS({ ...s, shifts: [...s.shifts, { code: '', name: '', start: '08:00', end: '17:00' }] })}>
              + turno
            </button>
          )}
        </div>
      )}
      {section === 'integrations' && (
        <div className="alert info">
          A comunicação dos documentos de transporte à AT usa a configuração em Configurações › Comunicação AT. Os leitores de códigos funcionam como teclado (escrevem o código e
          Enter) em qualquer campo de pesquisa.
        </div>
      )}
      {section === 'audit' && (
        <>
          <div className="card" style={{ marginBottom: 16 }}>
            <h3 style={{ marginTop: 0 }}>Permissões</h3>
            <ul className="small" style={{ margin: 0 }}>
              <li>
                <strong>Operador</strong>: receções (descarga e conferência), arrumação, movimentos, picking, packing, cargas, tarefas e parque.
              </li>
              <li>
                <strong>Gestor</strong>: o anterior e ainda zonas e posições, entrada em stock, ajustamentos, aprovação de inventários, transferências, devoluções, abates, lotes e
                configurações.
              </li>
              <li>Os perfis de cada utilizador definem-se em Configurações › Utilizadores (módulo Logística).</li>
            </ul>
          </div>
          <h3>Registo de alterações</h3>
          <DataTable
            rows={s.audit}
            empty="Sem registos."
            exportTitle="Auditoria do WMS"
            columns={[
              { h: 'Quando', r: (a: any) => hm(a.createdAt) },
              { h: 'Utilizador', r: (a: any) => a.user ?? '' },
              { h: 'Ação', r: (a: any) => a.action },
              { h: 'Objeto', r: (a: any) => String(a.entity).replace('wms.', '') },
            ]}
          />
        </>
      )}
      {!ro && section === 'rules' && (
        <button className="btn small" disabled={busy} onClick={() => confirm('Repor todas as configurações do WMS por omissão?') && save({ reset: true })}>
          Repor valores por omissão
        </button>
      )}
    </>
  );
}
