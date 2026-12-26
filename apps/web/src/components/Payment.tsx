import { useQuery } from '@tanstack/react-query';
import { get } from '../lib/api';
import { dmy } from '../lib/format';
import { Field } from './ui';

/** Meios de recebimento: os cartões (débito/crédito) passam a Multibanco */
export const PAY_OPTIONS: Array<[string, string]> = [
  ['NU', 'Numerário'],
  ['MB', 'Multibanco (cartão de débito/crédito, MB Way)'],
  ['TB', 'Transferência bancária'],
  ['CH', 'Cheque'],
  ['OU', 'Outro'],
];

/** Bancos mais comuns em Portugal (sugestões para o banco do cheque) */
const PT_BANKS = [
  'Caixa Geral de Depósitos',
  'Millennium BCP',
  'Novo Banco',
  'Santander',
  'BPI',
  'Crédito Agrícola',
  'Banco Montepio',
  'Bankinter',
  'EuroBic',
  'Banco CTT',
  'ActivoBank',
  'Banco Best',
  'Abanca',
  'BBVA',
];

export type PayState = { accountId: string; chequeBank: string; chequeNumber: string; chequeDate: string };
export const emptyPay = (date = ''): PayState => ({ accountId: '', chequeBank: '', chequeNumber: '', chequeDate: date });

/** O que falta preencher (ou null se estiver completo) */
export function payMissing(method: string, p: PayState) {
  if ((method === 'TB' || method === 'MB') && !p.accountId) return method === 'TB' ? 'Indique o banco onde entrou a transferência' : 'Indique o banco do Multibanco';
  if (method === 'CH' && (!p.chequeBank.trim() || !p.chequeNumber.trim() || !p.chequeDate)) return 'Indique o banco, o número e a data do cheque';
  return null;
}

/** Campos a enviar à API */
export function payPayload(method: string, p: PayState) {
  return {
    accountId: method === 'TB' || method === 'MB' ? p.accountId || undefined : undefined,
    cheque: method === 'CH' ? { bank: p.chequeBank.trim(), number: p.chequeNumber.trim(), date: p.chequeDate } : undefined,
  };
}

/** Campos do meio de pagamento: banco (transferência/Multibanco) ou dados do cheque. Para usar dentro de um .form-grid */
export function PaymentFields({
  method,
  onMethod,
  pay,
  onPay,
  date,
}: {
  method: string;
  onMethod: (m: string) => void;
  pay: PayState;
  onPay: (p: PayState) => void;
  date: string;
}) {
  const { data: accounts = [] } = useQuery({ queryKey: ['treasury-accounts'], queryFn: () => get<any[]>('/treasury/accounts') });
  const banks = accounts.filter((a) => a.type === 'BANK' && a.active);
  const set = (k: keyof PayState, v: string) => onPay({ ...pay, [k]: v });
  const opts = PAY_OPTIONS.some(([k]) => k === method) ? PAY_OPTIONS : [...PAY_OPTIONS, [method, method] as [string, string]];
  return (
    <>
      <Field label="Meio de pagamento">
        <select value={method} onChange={(e) => onMethod(e.target.value)}>
          {opts.map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </Field>
      {(method === 'TB' || method === 'MB') && (
        <Field label={method === 'TB' ? 'Banco onde entrou a transferência' : 'Banco do terminal Multibanco'}>
          <select value={pay.accountId} onChange={(e) => set('accountId', e.target.value)}>
            <option value="">Escolha o banco…</option>
            {banks.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.iban ? ` · …${a.iban.slice(-4)}` : ''}
              </option>
            ))}
          </select>
        </Field>
      )}
      {method === 'CH' && (
        <>
          <Field label="Banco do cheque">
            <input list="pt-banks" value={pay.chequeBank} placeholder="ex.: Caixa Geral de Depósitos" onChange={(e) => set('chequeBank', e.target.value)} />
            <datalist id="pt-banks">
              {PT_BANKS.map((b) => (
                <option key={b} value={b} />
              ))}
            </datalist>
          </Field>
          <Field label="N.º do cheque">
            <input inputMode="numeric" value={pay.chequeNumber} onChange={(e) => set('chequeNumber', e.target.value)} />
          </Field>
          <Field label="Data do cheque">
            <input type="date" value={pay.chequeDate} onChange={(e) => set('chequeDate', e.target.value)} />
            <span className="muted small">
              {pay.chequeDate && pay.chequeDate > date ? `Pré-datado: fica em carteira até ${dmy(pay.chequeDate)}` : 'Entra na folha de caixa para depósito'}
            </span>
          </Field>
        </>
      )}
      {method === 'NU' && <p className="muted small span-2 self-end">O numerário entra na caixa e aparece na folha de caixa para depósito do dia.</p>}
    </>
  );
}
