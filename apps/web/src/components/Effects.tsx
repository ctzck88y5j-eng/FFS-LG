import { Link } from 'react-router-dom';
import { DELIVERY, eur, qty } from '../lib/format';

/** Resultado de uma simulação (API: SimulationService) */
export interface Effects {
  documents: Array<{
    id: string;
    kind: 'sale' | 'receipt' | 'purchase' | 'payment';
    number: string;
    typeName: string;
    party: string;
    total: string;
    created: boolean;
    before: { status: string; openAmount: string | null; deliveryStatus: string | null } | null;
    after: { status: string; openAmount: string | null; deliveryStatus: string | null };
  }>;
  stock: Array<{ productId: string; code: string; description: string; unit: string; warehouse: string; before: string; after: string; delta: string }>;
  costs: Array<{ code: string; description: string; before: string; after: string }>;
  treasury: Array<{ account: string; before: string; after: string; movements: Array<{ date: string; description: string; amount: string }> }>;
  balances: Array<{ kind: 'customer' | 'supplier'; id: string; name: string; before: string; after: string }>;
  warnings: string[];
}
export interface Simulation<T = any> {
  committed: boolean;
  result: T;
  effects: Effects;
}

const STATUS: Record<string, string> = { N: 'Normal', A: 'Anulado', F: 'Faturado/concluído' };
const linkOf = (d: Effects['documents'][number]) =>
  d.kind === 'sale'
    ? `/vendas/documentos/${d.id}`
    : d.kind === 'purchase'
      ? `/compras/documentos/${d.id}`
      : d.kind === 'receipt'
        ? '/vendas/recibos'
        : '/financeiro/pagar/pagamentos';

function change(d: Effects['documents'][number]) {
  if (d.created) return <span className="badge green">Novo</span>;
  const parts: string[] = [];
  if (d.before?.status !== d.after.status) parts.push(`${STATUS[d.before?.status ?? ''] ?? d.before?.status} → ${STATUS[d.after.status] ?? d.after.status}`);
  if (d.before?.openAmount != null && d.before.openAmount !== d.after.openAmount) parts.push(`em aberto ${eur(d.before.openAmount)} → ${eur(d.after.openAmount)}`);
  if (d.before?.deliveryStatus !== d.after.deliveryStatus)
    parts.push(`entrega: ${DELIVERY[d.before?.deliveryStatus ?? ''] ?? '—'} → ${DELIVERY[d.after.deliveryStatus ?? ''] ?? '—'}`);
  return <span>{parts.join(' · ') || 'Alterado'}</span>;
}

const Delta = ({ v }: { v: number }) => (
  <strong style={{ color: v < 0 ? 'var(--red)' : v > 0 ? 'var(--green)' : undefined }}>
    {v > 0 ? '+' : ''}
    {qty(v)}
  </strong>
);

/** Mostra o que uma operação vai mudar (ou mudou). Texto sempre presente — nunca só cor. */
export function EffectsView({ effects, steps, committed, provisional }: { effects: Effects; steps?: string[]; committed?: boolean; provisional?: boolean }) {
  const { documents, stock, costs, treasury, balances, warnings } = effects;
  return (
    <div className="effects">
      <div className={`sim-banner ${committed ? 'done' : ''}`} role="note">
        {committed ? '✔ Alterações gravadas.' : `Simulação: nada foi gravado.${provisional ? ' Os números dos documentos são provisórios.' : ''}`}
      </div>
      {warnings.length > 0 && (
        <div className="alert warn" role="alert">
          <strong>Atenção</strong>
          <ul>
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      {steps && steps.length > 0 && (
        <section>
          <h3>Passos</h3>
          <ol className="steps">
            {steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </section>
      )}
      {documents.length > 0 && (
        <section>
          <h3>Documentos</h3>
          <table className="compact">
            <thead>
              <tr>
                <th>Documento</th>
                <th>Entidade</th>
                <th className="num">Total</th>
                <th>Efeito</th>
              </tr>
            </thead>
            <tbody>
              {documents.map((d) => (
                <tr key={d.id}>
                  <td>
                    {committed || !d.created ? <Link to={linkOf(d)}>{d.number}</Link> : d.number} <span className="muted">{d.typeName}</span>
                  </td>
                  <td>{d.party}</td>
                  <td className="num">{eur(d.total)}</td>
                  <td>{change(d)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {stock.length > 0 && (
        <section>
          <h3>Stock</h3>
          <table className="compact">
            <thead>
              <tr>
                <th>Artigo</th>
                <th>Armazém</th>
                <th className="num">Antes</th>
                <th className="num">Variação</th>
                <th className="num">Depois</th>
              </tr>
            </thead>
            <tbody>
              {stock.map((s) => (
                <tr key={s.code + s.warehouse} className={Number(s.after) < 0 ? 'row-warn' : ''}>
                  <td>
                    {s.code} <span className="muted">{s.description}</span>
                  </td>
                  <td>{s.warehouse}</td>
                  <td className="num">{qty(s.before)}</td>
                  <td className="num">
                    <Delta v={Number(s.delta)} />
                  </td>
                  <td className="num">
                    {qty(s.after)} {s.unit}
                    {Number(s.after) < 0 && ' (negativo)'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {costs.length > 0 && (
        <section>
          <h3>Custo médio</h3>
          <table className="compact">
            <tbody>
              {costs.map((c) => (
                <tr key={c.code}>
                  <td>
                    {c.code} <span className="muted">{c.description}</span>
                  </td>
                  <td className="num">
                    {eur(c.before)} → <strong>{eur(c.after)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {treasury.length > 0 && (
        <section>
          <h3>Tesouraria</h3>
          <table className="compact">
            <tbody>
              {treasury.map((t) => (
                <tr key={t.account}>
                  <td>
                    <strong>{t.account}</strong>
                    {t.movements.map((m) => (
                      <div key={m.description + m.amount} className="muted small">
                        {m.description}: {eur(m.amount)}
                      </div>
                    ))}
                    {!t.movements.length && <div className="muted small">Movimento retirado ou estornado</div>}
                  </td>
                  <td className="num">
                    {eur(t.before)} → <strong>{eur(t.after)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {balances.length > 0 && (
        <section>
          <h3>Contas correntes</h3>
          <table className="compact">
            <tbody>
              {balances.map((b) => (
                <tr key={b.kind + b.id}>
                  <td>
                    {b.name} <span className="muted">{b.kind === 'customer' ? 'cliente' : 'fornecedor'}</span>
                  </td>
                  <td className="num">
                    {eur(b.before)} → <strong>{eur(b.after)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {!documents.length && !stock.length && !treasury.length && !balances.length && !costs.length && (
        <p className="muted">Sem efeitos em documentos, stock, tesouraria ou contas correntes.</p>
      )}
    </div>
  );
}
