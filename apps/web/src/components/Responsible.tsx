import { useQuery } from '@tanstack/react-query';
import { get } from '../lib/api';
import { Field } from './ui';

export type Resp = { responsibleId: string; chargeResponsible: boolean };
export const emptyResp = (): Resp => ({ responsibleId: '', chargeResponsible: false });

/**
 * Responsável por uma quebra / falta de stock (ex.: o motorista que partiu 2 caixas no transporte).
 * Se o valor lhe for imputado, a contabilidade regista-o como valor a receber do colaborador (278) em vez de perda (684).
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
      <label className="field check self-end">
        <span>
          <input type="checkbox" checked={value.chargeResponsible} disabled={!value.responsibleId} onChange={(e) => onChange({ ...value, chargeResponsible: e.target.checked })} />{' '}
          Imputar o valor ao responsável{valueEur ? ` (${valueEur.toLocaleString('pt-PT', { style: 'currency', currency: 'EUR' })})` : ''}
        </span>
        <span className="muted small">{value.chargeResponsible ? 'Fica a dever à empresa (conta 278)' : 'Perda da empresa ao preço de compra (conta 684)'}</span>
      </label>
    </>
  );
}
