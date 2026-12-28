import { qty } from '../lib/format';

/** Linha por satisfazer de uma encomenda que voltou do picking com faltas */
export type MissingLine = { lineId: string; code: string; description: string; unit: string; quantity: number; available: number };

/**
 * Estado de uma encomenda que voltou do picking com faltas:
 * NO_STOCK — a laranja, à espera de stock; PARTIAL — já há stock: parcialmente preparada.
 */
export function BackorderTag({ o }: { o: { backorder?: string | null } }) {
  if (o.backorder === 'NO_STOCK') return <div className="small backorder-txt">por satisfazer · sem stock</div>;
  if (o.backorder === 'PARTIAL') return <div className="small partial-txt">parcialmente preparada</div>;
  return null;
}

/** Só os artigos e as quantidades que ficaram por satisfazer */
export function MissingLines({ missing }: { missing: MissingLine[] }) {
  return (
    <div className="missing-lines">
      {missing.map((m) => (
        <div key={m.lineId} title={m.description}>
          <b>{m.code}</b> × {qty(m.quantity)} {m.unit}
          {m.available > 0 && m.available < m.quantity && <span className="muted"> (há {qty(m.available)})</span>}
        </div>
      ))}
    </div>
  );
}
