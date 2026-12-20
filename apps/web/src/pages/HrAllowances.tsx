import { useQuery } from '@tanstack/react-query';
import { get } from '../lib/api';
import { Badge } from '../components/ui';

export interface Allowance {
  code: string;
  amount: string;
  quantity?: number;
  modality?: string;
  description?: string;
  irs?: boolean;
  ss?: boolean;
  lostOnUnjustified?: boolean;
}

interface AllowanceType {
  code: string;
  label: string;
  irs: boolean;
  ss: boolean;
  irsExemptPctOfBase?: number;
  inHoliday: boolean;
  inChristmas: boolean;
  legal: string;
  hint: string;
}

const IHT_MODALITIES: Record<string, string> = {
  SEM_LIMITES: 'Sem sujeição aos limites máximos',
  ALARGAMENTO: 'Alargamento da prestação a um n.º de horas',
  ACORDADO: 'Observância do período normal acordado',
};

const n = (v: unknown) => Number(String(v ?? '').replace(',', '.')) || 0;
const eur = (v: number) => v.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';

/** Mesmas fórmulas da API (payroll-calc.ts): valor-hora art. 271.º CT e mínimo da IHT art. 265.º CT. */
export function ihtMinimum(base: number, weeklyHours: number, modality = 'SEM_LIMITES') {
  if (!weeklyHours) return 0;
  const hour = ((base * 12) / (52 * weeklyHours)) * 1.25;
  return Math.round(hour * (modality === 'ACORDADO' ? 2 : 5) * (52 / 12) * 100) / 100;
}
const monthly = (a: Allowance) => (a.code === 'DIUT' ? n(a.amount) * (a.quantity ?? 1) : n(a.amount));

/**
 * Subsídios e abonos previstos nos contratos coletivos: cada um é opcional (ativa-se com a caixa),
 * com o tratamento em IRS/Segurança Social e validação dos mínimos legais.
 */
export function AllowancesEditor({
  value,
  onChange,
  baseSalary,
  weeklyHours,
}: {
  value: Allowance[];
  onChange: (v: Allowance[]) => void;
  baseSalary: string;
  weeklyHours: string;
}) {
  const { data: types = [] } = useQuery({ queryKey: ['allowance-types'], queryFn: () => get<AllowanceType[]>('/hr/allowance-types'), staleTime: Infinity });
  const list = value ?? [];
  const base = n(baseSalary);
  const hours = n(weeklyHours) || 40;
  const find = (code: string) => list.findIndex((a) => a.code === code);
  const patch = (i: number, p: Partial<Allowance>) => onChange(list.map((a, j) => (j === i ? { ...a, ...p } : a)));
  const toggle = (t: AllowanceType, on: boolean) => {
    if (!on) return onChange(list.filter((a) => a.code !== t.code));
    const init: Allowance = { code: t.code, amount: '' };
    if (t.code === 'DIUT') init.quantity = 1;
    if (t.code === 'IHT') {
      init.modality = 'SEM_LIMITES';
      init.amount = base ? ihtMinimum(base, hours).toFixed(2) : '';
    }
    if (t.code === 'ASSID') init.lostOnUnjustified = true;
    if (t.code === 'OUTRO') Object.assign(init, { description: '', irs: true, ss: true });
    onChange([...list, init]);
  };
  const total = list.reduce((s, a) => s + monthly(a), 0);

  return (
    <div className="allowances">
      {types.map((t) => {
        const i = find(t.code);
        const a = i >= 0 ? list[i] : null;
        const v = a ? monthly(a) : 0;
        const warn: string[] = [];
        const info: string[] = [];
        if (a && t.code === 'IHT') {
          const min = ihtMinimum(base, hours, a.modality);
          info.push(`Mínimo legal: ${eur(min)} por mês`);
          if (v < min) warn.push(`Abaixo do mínimo legal (art. 265.º CT), salvo valor diferente no contrato coletivo.`);
        }
        if (a && t.code === 'FALHAS' && base) {
          const lim = base * 0.05;
          info.push(`Isento de IRS até ${eur(lim)} (5% do vencimento)`);
          if (v > lim) warn.push(`${eur(v - lim)} acima do limite: essa parte é tributada em IRS.`);
        }
        const irs = t.code === 'OUTRO' ? a?.irs !== false : t.irs;
        const ss = t.code === 'OUTRO' ? a?.ss !== false : t.ss;
        return (
          <div key={t.code} className={`allowance-row ${a ? 'on' : ''}`}>
            <label className="allowance-head">
              <input type="checkbox" checked={!!a} onChange={(e) => toggle(t, e.target.checked)} />
              <strong>{t.label}</strong>
              <span className="allowance-tags">
                {t.irsExemptPctOfBase ? (
                  <Badge color="green" label={`IRS acima de ${t.irsExemptPctOfBase}%`} />
                ) : (
                  <Badge color={irs ? 'orange' : 'green'} label={irs ? 'IRS' : 'Isento IRS'} />
                )}
                <Badge color={ss ? 'orange' : 'green'} label={ss ? 'Seg. Social' : 'Isento SS'} />
                {t.inHoliday && <Badge color="blue" label="Sub. férias" />}
                {t.inChristmas && <Badge color="blue" label="Sub. Natal" />}
              </span>
            </label>
            <div className="muted small">{a ? t.legal : t.hint}</div>
            {a && (
              <div className="form-grid mt-s">
                {t.code === 'OUTRO' && (
                  <label className="field span-2">
                    Descrição
                    <input value={a.description ?? ''} onChange={(e) => patch(i, { description: e.target.value })} placeholder="ex.: Subsídio de línguas" />
                  </label>
                )}
                {t.code === 'DIUT' && (
                  <label className="field">
                    N.º de diuturnidades
                    <input type="number" min={1} max={50} value={a.quantity ?? 1} onChange={(e) => patch(i, { quantity: Math.max(1, Number(e.target.value) || 1) })} />
                  </label>
                )}
                {t.code === 'IHT' && (
                  <label className="field span-2">
                    Modalidade (art. 219.º CT)
                    <select value={a.modality ?? 'SEM_LIMITES'} onChange={(e) => patch(i, { modality: e.target.value })}>
                      {Object.entries(IHT_MODALITIES).map(([k, l]) => (
                        <option key={k} value={k}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="field">
                  {t.code === 'DIUT' ? 'Valor de cada uma (€)' : 'Valor mensal (€)'}
                  <input inputMode="decimal" value={a.amount} onChange={(e) => patch(i, { amount: e.target.value })} />
                </label>
                {t.code === 'IHT' && base > 0 && (
                  <div className="field">
                    &nbsp;
                    <button type="button" className="btn small" onClick={() => patch(i, { amount: ihtMinimum(base, hours, a.modality).toFixed(2) })}>
                      Usar o mínimo legal
                    </button>
                  </div>
                )}
                {t.code === 'ASSID' && (
                  <label className="field check">
                    <input type="checkbox" checked={a.lostOnUnjustified !== false} onChange={(e) => patch(i, { lostOnUnjustified: e.target.checked })} /> Perde-se com faltas
                    injustificadas no mês
                  </label>
                )}
                {t.code === 'OUTRO' && (
                  <>
                    <label className="field check">
                      <input type="checkbox" checked={a.irs !== false} onChange={(e) => patch(i, { irs: e.target.checked })} /> Sujeito a IRS
                    </label>
                    <label className="field check">
                      <input type="checkbox" checked={a.ss !== false} onChange={(e) => patch(i, { ss: e.target.checked })} /> Sujeito a Seg. Social
                    </label>
                  </>
                )}
              </div>
            )}
            {info.map((m) => (
              <div key={m} className="small mt-s">
                ℹ️ {m}
              </div>
            ))}
            {warn.map((m) => (
              <div key={m} className="alert warn mt-s">
                {m}
              </div>
            ))}
          </div>
        );
      })}
      {list.length > 0 && (
        <div className="allowance-total">
          Total mensal de subsídios e abonos: <strong>{eur(total)}</strong> <span className="muted small">(proporcional nos meses incompletos)</span>
        </div>
      )}
    </div>
  );
}
