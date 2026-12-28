import { useQuery } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import { get, openFile } from '../lib/api';
import { dmy, DOC_NAMES, eur, STATUS } from '../lib/format';
import { useAction } from './ui';

export type TraceKind = 'doc' | 'pdoc' | 'receipt' | 'spay' | 'picking' | 'treasury' | 'journal' | 'asset' | 'ret';

type Acc = { journal: string; ref: string; account: string; name: string; debit: number; credit: number };
type TNode = {
  kind: TraceKind;
  id: string;
  type: string;
  number: string;
  date: string | null;
  party: string;
  total: number | null;
  status: string;
  depth?: number;
  parent?: string;
  accounting: Acc[];
};

const NAMES: Record<string, string> = {
  ...DOC_NAMES,
  PAG: 'Pagamento a fornecedor',
  PICK: 'Picking',
  TES: 'Movimento de tesouraria',
  LAN: 'Lançamento contabilístico',
  IMO: 'Imobilizado',
  DEV: 'Devolução (entrada e inspeção)',
};
const STATE: Record<string, string> = {
  ...STATUS,
  OPEN: 'Em preparação',
  DONE: 'Concluído',
  CANCELLED: 'Cancelado',
  RECONCILIADO: 'Reconciliado',
  ABATIDO: 'Abatido',
  ABERTA: 'Aberta',
  INSPECAO: 'Em inspeção',
  FECHADA: 'Fechada',
  ANULADA: 'Anulada',
};
const JOURNALS: Record<string, string> = { VND: 'Vendas', CMP: 'Compras', CXB: 'Caixa e bancos', OPD: 'Operações diversas', SAL: 'Salários', ABE: 'Abertura' };

/** Caminho da ficha de cada nó (ou null quando só há PDF / lista) */
function href(n: TNode): string | null {
  switch (n.kind) {
    case 'doc':
      return `/vendas/documentos/${n.id}`;
    case 'pdoc':
      return `/compras/documentos/${n.id}`;
    case 'picking':
      return `/logistica/picking/${n.id}`;
    case 'spay':
      return '/financeiro/pagar/pagamentos';
    case 'treasury':
      return '/financeiro/tesouraria/movimentos';
    case 'journal':
      return '/financeiro/contabilidade/lancamentos';
    case 'asset':
      return '/financeiro/ativos/imobilizado';
    case 'ret':
      return '/logistica/devolucoes-clientes';
    default:
      return null;
  }
}

function NodeRow({ n, current }: { n: TNode; current?: boolean }) {
  const [open, setOpen] = useState(!!current && n.accounting.length > 0);
  const { run } = useAction();
  const to = href(n);
  const label = (
    <>
      <span className="trace-type">{n.type}</span> <b>{n.number}</b>
    </>
  );
  return (
    <>
      <div className={`trace-node${current ? ' current' : ''}`} style={{ marginLeft: Math.max(0, (n.depth ?? 1) - 1) * 22 }}>
        <div className="trace-main">
          {current ? (
            label
          ) : n.kind === 'receipt' ? (
            <a href="#" onClick={(e) => (e.preventDefault(), run(() => openFile(`/receipts/${n.id}/pdf`, `${n.number.replace(/[\\/ ]+/g, '_')}.pdf`)))}>
              {label}
            </a>
          ) : to ? (
            <Link to={to}>{label}</Link>
          ) : (
            label
          )}
          <span className="muted small"> {NAMES[n.type] ?? ''}</span>
          {n.status && n.status !== 'N' && (
            <span className={`badge ${n.status === 'A' || n.status === 'CANCELLED' || n.status === 'ANULADA' ? 'red' : ''}`}>{STATE[n.status] ?? n.status}</span>
          )}
        </div>
        <div className="trace-meta small">
          {n.date && <span>{dmy(n.date)}</span>}
          {n.party && <span className="muted">{n.party}</span>}
          {n.total != null && <span className="num">{eur(n.total)}</span>}
          {n.accounting.length > 0 && (
            <button className="btn small" onClick={() => setOpen(!open)} title="Lançamentos contabilísticos deste documento">
              📒 {open ? 'Esconder' : 'Contabilidade'}
            </button>
          )}
        </div>
      </div>
      {open && (
        <div className="trace-acc" style={{ marginLeft: Math.max(0, (n.depth ?? 1) - 1) * 22 }}>
          <table>
            <thead>
              <tr>
                <th>Diário</th>
                <th>Conta</th>
                <th className="num">Débito</th>
                <th className="num">Crédito</th>
              </tr>
            </thead>
            <tbody>
              {n.accounting.map((a, i) => (
                <tr key={i}>
                  <td className="muted">{JOURNALS[a.journal] ?? a.journal}</td>
                  <td>
                    <b>{a.account}</b> <span className="muted">{a.name}</span>
                  </td>
                  <td className="num">{a.debit ? eur(a.debit) : ''}</td>
                  <td className="num">{a.credit ? eur(a.credit) : ''}</td>
                </tr>
              ))}
              <tr className="trace-acc-tot">
                <td colSpan={2}>Total</td>
                <td className="num">{eur(n.accounting.reduce((s, a) => s + a.debit, 0))}</td>
                <td className="num">{eur(n.accounting.reduce((s, a) => s + a.credit, 0))}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/**
 * Seguimento 360° de um documento: de onde veio (origem) e o que se seguiu (faturas, recibos,
 * pagamentos, picking, tesouraria), com os lançamentos contabilísticos de cada um.
 */
export function DocTrace({ kind, id }: { kind: TraceKind; id: string }) {
  const { data } = useQuery({ queryKey: ['trace', kind, id], queryFn: () => get<{ root: TNode; origins: TNode[]; following: TNode[] }>(`/trace/${kind}/${id}`) });
  if (!data) return null;
  // origem: do mais antigo para o mais próximo
  const origins = [...data.origins].sort((a, b) => (b.depth ?? 0) - (a.depth ?? 0)).map((n) => ({ ...n, depth: 1 }));
  // seguintes em árvore: cada documento logo a seguir àquele de onde nasceu
  const kids = new Map<string, TNode[]>();
  for (const n of data.following) kids.set(n.parent ?? '', [...(kids.get(n.parent ?? '') ?? []), n]);
  const following: TNode[] = [];
  const dfs = (k: string, depth: number) => {
    for (const n of kids.get(k) ?? []) {
      following.push({ ...n, depth });
      dfs(`${n.kind}:${n.id}`, depth + 1);
    }
  };
  dfs(`${data.root.kind}:${data.root.id}`, 1);
  return (
    <div className="card mt trace">
      <h3 style={{ marginTop: 0 }}>🔗 Seguimento do documento</h3>
      <div className="trace-sec">De onde vem</div>
      {origins.length ? origins.map((n) => <NodeRow key={`${n.kind}${n.id}`} n={n} />) : <div className="muted small trace-none">Não nasceu de outro documento.</div>}
      <div className="trace-sec">Este documento</div>
      <NodeRow n={{ ...data.root, depth: 1 }} current />
      <div className="trace-sec">O que se seguiu</div>
      {following.length ? (
        following.map((n) => (
          <Fragment key={`${n.kind}${n.id}`}>
            <NodeRow n={n} />
          </Fragment>
        ))
      ) : (
        <div className="muted small trace-none">Ainda não deu origem a outros documentos.</div>
      )}
    </div>
  );
}
