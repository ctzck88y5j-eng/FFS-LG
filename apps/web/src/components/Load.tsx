/** Carga da viatura: peso bruto da mercadoria face à carga útil (tara disponível). */
export const fmtKg = (v: number | string | null | undefined) => `${new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 0 }).format(Number(v ?? 0))} kg`;

export type VehicleRef = { id: string; plate: string; description?: string; tareKg: string; grossKg: string; payloadKg: string; capacityKg: string };

export function loadLevel(weight: number, capacity: number) {
  if (!capacity) return 'none';
  const pct = (weight / capacity) * 100;
  return weight > capacity ? 'over' : pct >= 90 ? 'warn' : 'ok';
}

export function LoadMeter({ weight, vehicle, missing = 0 }: { weight: number; vehicle: VehicleRef | null; missing?: number }) {
  const cap = Number(vehicle?.capacityKg ?? 0);
  const level = loadLevel(weight, cap);
  const pct = cap ? (weight / cap) * 100 : 0;
  return (
    <div className={`load-meter ${level}`} role="status">
      <div className="load-head">
        <span>
          Carga: <strong>{fmtKg(weight)}</strong>
          {vehicle && cap > 0 && (
            <>
              {' '}
              de {fmtKg(cap)} ({Math.round(pct)}%)
            </>
          )}
        </span>
        {level === 'over' && <span className="load-tag">⚠ Excesso: +{fmtKg(weight - cap)}</span>}
        {level === 'warn' && <span className="load-tag">▲ Perto do limite</span>}
        {level === 'ok' && <span className="load-tag">✓ Dentro da carga útil</span>}
      </div>
      {vehicle && cap > 0 && (
        <div className="load-bar" aria-hidden>
          <div style={{ width: `${Math.min(pct, 100)}%` }} />
        </div>
      )}
      {!vehicle && <div className="muted small">Escolha a viatura para controlar a carga.</div>}
      {vehicle && !cap && <div className="muted small">A viatura {vehicle.plate} não tem tara/peso bruto definidos.</div>}
      {missing > 0 && <div className="muted small">{missing} artigo(s) sem peso na ficha (não entram na soma).</div>}
    </div>
  );
}
