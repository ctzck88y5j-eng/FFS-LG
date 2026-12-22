import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '../../components/ui';
import { post } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { CrudPage, type ColSpec, type FieldSpec, type Filter, useHr, useHrRefresh } from '../hr/common';

export { Section, Toolbar, YearPick, dd, money, pctf, n1, nn, year0 } from '../hr/common';
export type { Row, FieldSpec, ColSpec } from '../hr/common';
type Row = Record<string, any>;

/** GET às APIs do Executive (cache partilhada com o refrescamento das listas) */
export const useEx = <T = any,>(path: string, params: Record<string, string | number | boolean | undefined | null> = {}, enabled = true) =>
  useHr<T>(path.startsWith('/') ? path : `/exec/${path}`, params, enabled);
export const useExRefresh = useHrRefresh;

const nf = (d = 0) => new Intl.NumberFormat('pt-PT', { maximumFractionDigits: d, minimumFractionDigits: 0 });
export const e0 = (v: unknown) => (v == null || v === '' ? '—' : `${nf(0).format(Number(v))} €`);
export const k0 = (v: unknown) =>
  v == null ? '—' : Math.abs(Number(v)) >= 1e6 ? `${nf(2).format(Number(v) / 1e6)} M€` : Math.abs(Number(v)) >= 1e4 ? `${nf(1).format(Number(v) / 1e3)} k€` : e0(v);
export const p1 = (v: unknown) => (v == null ? '—' : `${nf(1).format(Number(v))}%`);
export const x2 = (v: unknown) => (v == null ? '—' : `${nf(2).format(Number(v))}x`);
export const d0 = (v: unknown) => (v == null ? '—' : `${nf(0).format(Number(v))} dias`);
export const i0 = (v: unknown) => (v == null ? '—' : nf(0).format(Number(v)));
/** valor com a unidade do indicador */
export const unitFmt = (v: unknown, unit?: string) =>
  v == null ? '—' : unit === '€' ? e0(v) : unit === '%' ? p1(v) : unit === 'x' ? x2(v) : unit === 'dias' ? d0(v) : `${nf(1).format(Number(v))}${unit ? ` ${unit}` : ''}`;

const L: Record<string, [string, string]> = {
  // empresas
  MAE: ['Empresa-mãe', 'purple'],
  SUBSIDIARIA: ['Subsidiária', 'blue'],
  ASSOCIADA: ['Associada', 'teal'],
  PARTICIPADA: ['Participada', 'grey'],
  EMPREENDIMENTO_CONJUNTO: ['Empreendimento conjunto', 'teal'],
  SUCURSAL: ['Sucursal', 'grey'],
  INTEGRAL: ['Integral', 'blue'],
  EQUIVALENCIA: ['Equivalência patrimonial', 'teal'],
  CUSTO: ['Custo', 'grey'],
  NAO_CONSOLIDA: ['Não consolida', 'grey'],
  // estados
  RASCUNHO: ['Rascunho', 'grey'],
  APROVADO: ['Aprovado', 'green'],
  EM_EXECUCAO: ['Em execução', 'purple'],
  CONCLUIDO: ['Concluído', 'green'],
  NAO_INICIADO: ['Não iniciado', 'grey'],
  EM_CURSO: ['Em curso', 'purple'],
  EM_RISCO: ['Em risco', 'orange'],
  ATINGIDO: ['Atingido', 'green'],
  FALHADO: ['Falhado', 'red'],
  PLANEADA: ['Planeada', 'blue'],
  CONCLUIDA: ['Concluída', 'green'],
  ATRASADA: ['Atrasada', 'red'],
  CANCELADA: ['Cancelada', 'grey'],
  ATIVO: ['Ativo', 'green'],
  MITIGADO: ['Mitigado', 'teal'],
  ACEITE: ['Aceite', 'grey'],
  FECHADO: ['Fechado', 'grey'],
  EM_NEGOCIACAO: ['Em negociação', 'orange'],
  TERMINADO: ['Terminado', 'grey'],
  SUSPENSO: ['Suspenso', 'orange'],
  EM_CURSO_A: ['Em curso', 'purple'],
  ABERTA: ['Aberta', 'orange'],
  FECHADA: ['Fechada', 'green'],
  ABERTO: ['Aberto', 'orange'],
  RESPONDIDO: ['Respondido', 'green'],
  RECUSADO: ['Recusado', 'grey'],
  PROPOSTO: ['Proposto', 'orange'],
  CANCELADO: ['Cancelado', 'grey'],
  AGENDADA: ['Agendada', 'blue'],
  REALIZADA: ['Realizada', 'teal'],
  ATA_APROVADA: ['Ata aprovada', 'green'],
  PENDENTE: ['Pendente', 'orange'],
  APROVADA: ['Aprovada', 'green'],
  REJEITADA: ['Rejeitada', 'red'],
  ADIADA: ['Adiada', 'grey'],
  EM_ANALISE: ['Em análise', 'orange'],
  REJEITADO: ['Rejeitado', 'red'],
  NAO_TESTADO: ['Não testado', 'grey'],
  EFICAZ: ['Eficaz', 'green'],
  DEFICIENTE: ['Deficiente', 'red'],
  SATISFATORIO: ['Satisfatório', 'green'],
  MELHORIA: ['Necessita melhoria', 'orange'],
  INSATISFATORIO: ['Insatisfatório', 'red'],
  // semáforos
  VERDE: ['Verde', 'green'],
  AMARELO: ['Amarelo', 'orange'],
  VERMELHO: ['Vermelho', 'red'],
  SEM_DADOS: ['Sem dados', 'grey'],
  CRITICO: ['Crítico', 'red'],
  ALTO: ['Alto', 'red'],
  MEDIO: ['Médio', 'orange'],
  BAIXO: ['Baixo', 'green'],
  ALTA: ['Alta', 'red'],
  MEDIA: ['Média', 'orange'],
  BAIXA: ['Baixa', 'green'],
  CRITICA: ['Crítica', 'red'],
  OK: ['OK', 'green'],
  EXCECAO: ['Exceção', 'red'],
  INFO: ['Para revisão', 'blue'],
  MELHOR: ['Melhor', 'green'],
  PROXIMO: ['Próximo', 'orange'],
  PIOR: ['Pior', 'red'],
};
export const sl = (s?: string | null) => L[s ?? '']?.[0] ?? s ?? '';
export const St = ({ s }: { s?: string | null }) => (s ? <Badge value={s} label={sl(s)} color={L[s]?.[1] ?? ''} /> : null);
export const o = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, sl(k)]));
export const oo = (pairs: Record<string, string>) => pairs;

export const PERSP: Record<string, string> = {
  FINANCEIRA: '💶 Financeira',
  CLIENTES: '🤝 Clientes',
  PROCESSOS: '⚙️ Processos internos',
  APRENDIZAGEM: '🌱 Aprendizagem e crescimento',
};
export const RISK_CAT: Record<string, string> = {
  FINANCEIRO: 'Financeiro',
  COMERCIAL: 'Comercial',
  OPERACIONAL: 'Operacional',
  FORNECEDORES: 'Fornecedores',
  TECNOLOGICO: 'Tecnológico',
  LEGAL: 'Legal e regulatório',
  ESTRATEGICO: 'Estratégico',
  AMBIENTAL: 'Ambiental',
};
export const BODY: Record<string, string> = {
  ASSEMBLEIA_GERAL: 'Assembleia geral',
  GERENCIA: 'Gerência',
  CONSELHO_ADMINISTRACAO: 'Conselho de administração',
  CONSELHO_FISCAL: 'Conselho fiscal',
  FISCAL_UNICO: 'Fiscal único / ROC',
  COMISSAO_EXECUTIVA: 'Comissão executiva',
  SECRETARIO: 'Secretário da sociedade',
  DIRECAO: 'Direção',
  COMITE: 'Comité',
};

/** Ligação para uma página */
export const Go = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} onClick={(e) => e.stopPropagation()}>
    {children}
  </Link>
);

/** Ref para as listas de escolha dos formulários */
export const ref = (entity: string, label?: (r: Row) => string): Partial<FieldSpec> => ({ type: 'ref', ref: `/exec/r/${entity}`, refLabel: label });

/** Lista de uma área do Executive com formulário */
export function ExCrud(p: {
  entity: string;
  title: string;
  sub?: ReactNode;
  columns: ColSpec[];
  fields: FieldSpec[];
  filters?: Filter[];
  params?: Record<string, string | number | undefined>;
  newLabel?: string;
  head?: ReactNode;
  rowActions?: (r: Row) => ReactNode;
  summary?: (rows: Row[]) => ReactNode;
  formExtra?: (r: Row | null) => ReactNode;
  children?: ReactNode;
}) {
  return <CrudPage base="/exec/r" searchHint="procurar…" {...p} />;
}

/** Ficheiro anexo de um registo do Executive (ata, contrato, apólice…) */
export function ExFile({ id, name }: { id: string; name?: string | null }) {
  const refresh = useExRefresh();
  const { can } = useAuth();
  const upload = async (file: File) => {
    if (file.size > 8 * 1024 * 1024) return alert('Ficheiro demasiado grande (máximo 8 MB)');
    const data = await new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result).split(',')[1] ?? '');
      r.onerror = () => rej(new Error('Não foi possível ler o ficheiro'));
      r.readAsDataURL(file);
    });
    await post(`/exec/r/file/${id}`, { name: file.name, mime: file.type || 'application/octet-stream', data });
    refresh();
  };
  const open = async () => {
    const { openFile } = await import('../../lib/api');
    await openFile(`/exec/r/file/${id}`);
  };
  return (
    <div className="row" style={{ gap: 8, marginTop: 12, alignItems: 'center' }}>
      {name ? (
        <button className="btn small" onClick={open}>
          📎 {name}
        </button>
      ) : (
        <span className="muted small">Sem ficheiro anexo.</span>
      )}
      {can('MANAGER') && (
        <label className="btn small">
          {name ? 'Substituir' : '📤 Anexar'}
          <input type="file" hidden accept=".pdf,image/*,.doc,.docx,.xlsx" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        </label>
      )}
    </div>
  );
}

/** Semáforo pequeno */
export const Dot = ({ s }: { s?: string | null }) => (
  <span title={sl(s)}>
    {s === 'VERDE' || s === 'OK' || s === 'MELHOR' ? '🟢' : s === 'AMARELO' || s === 'PROXIMO' ? '🟡' : s === 'VERMELHO' || s === 'EXCECAO' || s === 'PIOR' ? '🔴' : '⚪'}
  </span>
);

/** Barra de progresso */
export const Progress = ({ v, tone }: { v?: number | null; tone?: string }) => (
  <div className="exec-progress" title={`${Math.round(Number(v) || 0)}%`}>
    <span style={{ width: `${Math.max(0, Math.min(100, Number(v) || 0))}%` }} className={tone ?? ''} />
  </div>
);

/** Tabela de duas colunas (rótulo / valor) */
export function KV({ rows }: { rows: Array<[ReactNode, ReactNode, ReactNode?]> }) {
  return (
    <table className="kv">
      <tbody>
        {rows.map(([a, b, c], i) => (
          <tr key={i}>
            <th>{a}</th>
            <td className="num">{b}</td>
            {c !== undefined && <td className="muted small">{c}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Nota explicativa */
export const Note = ({ children }: { children: ReactNode }) => (
  <p className="muted small" style={{ marginTop: 8 }}>
    {children}
  </p>
);

export const SEV_ICON: Record<string, string> = { CRITICO: '🔴', ALTO: '🟠', MEDIO: '🟡' };
