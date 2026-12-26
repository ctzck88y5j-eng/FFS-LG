import { useQuery } from '@tanstack/react-query';
import { get } from '../lib/api';
import { Field } from './ui';

export type Resp = { responsibleId: string; chargeResponsible: boolean };
export const emptyResp = (): Resp => ({ responsibleId: '', chargeResponsible: false });

/**
 * Responsável por uma quebra / falta de stock (ex.: o motorista que partiu 2 caixas no transporte).
 * Na contabilidade a quebra é sempre uma perda em inventários (684), ao preço de compra.
 * O valor fica na ficha do colaborador (separador Quebras), como indicador para a avaliação.
 */
export function ResponsibleFields({ value, onChange, valueEur }: { value: Resp; onChange: (r: Resp) => void; valueEur?: number }) {
  const { data: employees = [] } = useQuery({ queryKey: ['/hr/employees', false], queryFn: () => get<any[]>('/hr/employees') });
  return (
    <>
      <Field label="Responsável pela quebra / falta">
        <select value={value.responsibleId} onChange={(e) => onChange({ ...value, responsibleId: e.target.value })}>
          <option value="">Escolha o colaborador…</option>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
              {e.jobTitle ? ` · ${e.jobTitle}` : ''}
            </option>
          ))}
        </select>
      </Field>
      <p className="muted small self-end">
        {valueEur ? `${valueEur.toLocaleString('pt-PT', { style: 'currency', currency: 'EUR' })} · ` : ''}Contabilidade: quebras de stock (perdas em inventários, 684), ao preço de
        compra. O valor fica na ficha do colaborador, para a avaliação.
      </p>
    </>
  );
}
