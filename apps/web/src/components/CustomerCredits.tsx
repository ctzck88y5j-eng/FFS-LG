import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dmy, eur, PAYMENT, today } from '../lib/format';
import { Field, Modal, useAction } from './ui';

/**
 * Créditos do cliente: valores recebidos a mais do que o liquidado nos recibos.
 * Não são faturas nem adiantamentos com IVA: são saldo credor da conta corrente, que se desconta
 * no próximo recibo (compensação de saldos) ou se devolve ao cliente.
 */
export function CustomerCredits({ customerId }: { customerId: string }) {
  const { can } = useAuth();
  const { data: credits = [] } = useQuery<any[]>({
    queryKey: ['credits', customerId, 'all'],
    queryFn: () => get(`/receipts/credits?customerId=${customerId}`),
  });
  const [refund, setRefund] = useState<any | null>(null);
  const qc = useQueryClient();
  const { run, busy } = useAction();
  if (!credits.length) return null;
  const open = credits.reduce((a, c) => a + Number(c.openAmount), 0);
  return (
    <div className="card mt">
      <h3>💶 Valores recebidos a mais (crédito do cliente)</h3>
      <p className="muted small">
        Pagamentos superiores ao valor das faturas. O excesso fica a crédito do cliente na conta corrente (sem IVA): é descontado no próximo recibo, por compensação de saldos, ou
        devolvido ao cliente. Disponível: <strong>{eur(open)}</strong>.
      </p>
      <table className="compact">
        <thead>
          <tr>
            <th>Data</th>
            <th>Origem</th>
            <th className="num">Valor</th>
            <th>Utilização / devolução</th>
            <th className="num">Disponível</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {credits.map((c) => (
            <tr key={c.id}>
              <td>{dmy(c.date)}</td>
              <td>{c.receiptNumber ?? c.notes}</td>
              <td className="num">{eur(c.amount)}</td>
              <td className="small">
                {c.moves.length
                  ? c.moves.map((m: any) => (
                      <div key={m.id}>
                        {dmy(m.date)} · {m.kind === 'USE' ? `compensado no ${m.receiptNumber ?? 'recibo'}` : `devolvido (${PAYMENT[m.paymentMethod] ?? m.paymentMethod})`} ·{' '}
                        {eur(m.amount)}
                        {m.kind === 'REFUND' && can('MANAGER') && (
                          <button
                            className="btn small"
                            style={{ marginLeft: 6 }}
                            disabled={busy}
                            onClick={() =>
                              confirm('Anular esta devolução? O valor volta a ficar a crédito do cliente.') &&
                              run(async () => {
                                await post(`/receipts/credit-moves/${m.id}/cancel`, {});
                                qc.invalidateQueries();
                              }, 'Devolução anulada')
                            }
                          >
                            Anular
                          </button>
                        )}
                      </div>
                    ))
                  : '—'}
              </td>
              <td className="num">
                <strong>{eur(c.openAmount)}</strong>
              </td>
              <td>
                {Number(c.openAmount) > 0 && can('MANAGER') && (
                  <button className="btn small" onClick={() => setRefund(c)}>
                    Devolver
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {refund && <RefundForm credit={refund} onClose={() => setRefund(null)} />}
    </div>
  );
}

function RefundForm({ credit, onClose }: { credit: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [amount, setAmount] = useState(String(Number(credit.openAmount)));
  const [method, setMethod] = useState('TB');
  const [date, setDate] = useState(today());
  const [notes, setNotes] = useState('');
  return (
    <Modal
      title="Devolver valor recebido a mais"
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy || !(Number(amount) > 0)}
          onClick={() =>
            run(async () => {
              await post(`/receipts/credits/${credit.id}/refund`, { amount: amount.replace(',', '.'), paymentMethod: method, date, notes });
              qc.invalidateQueries();
              onClose();
            }, 'Devolução registada')
          }
        >
          Registar devolução
        </button>
      }
    >
      <p className="muted small">
        A devolução sai da tesouraria (caixa ou banco) e anula o crédito do cliente na conta corrente. Guarde o comprovativo da transferência ou um recibo assinado pelo cliente.
      </p>
      <div className="form-grid">
        <Field label={`Valor € (disponível ${eur(credit.openAmount)})`}>
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Data">
          <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Meio">
          <select value={method} onChange={(e) => setMethod(e.target.value)}>
            {Object.entries(PAYMENT)
              .filter(([k]) => k !== 'CS')
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Observações" className="span-2">
          <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="ex.: IBAN do cliente, referência da transferência" />
        </Field>
      </div>
    </Modal>
  );
}
