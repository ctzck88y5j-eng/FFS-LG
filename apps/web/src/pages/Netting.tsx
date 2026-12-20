import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { get, post, qs } from '../lib/api';
import { DOC_NAMES, dmy, eur, today } from '../lib/format';
import { DataTable, Field, PageHead, useAction } from '../components/ui';

/**
 * Encontro de contas: entidades que são ao mesmo tempo clientes e fornecedores (mesmo NIF).
 * Compensa o que nos devem com o que lhes devemos, emitindo um recibo e um pagamento do mesmo valor
 * com o meio «Compensação de saldos» (não movimenta bancos nem caixa).
 */
export function Netting() {
  const [sp, setSp] = useSearchParams();
  const c = sp.get('c') ?? '';
  const { data: list = [] } = useQuery<any[]>({ queryKey: ['netting'], queryFn: () => get('/netting') });
  const pick = (id: string | null) => setSp(id ? { c: id } : {}, { replace: true });
  return (
    <>
      <PageHead title="Encontro de contas" sub="Clientes que também são fornecedores (mesmo NIF): ver as duas contas juntas e compensar saldos">
        {c && (
          <button className="btn" onClick={() => pick(null)}>
            ← Todas as entidades
          </button>
        )}
      </PageHead>
      {c ? (
        <Compensate customerId={c} />
      ) : (
        <>
          <div className="alert info">
            Uma entidade é considerada cliente e fornecedor quando existe com o mesmo NIF nas duas fichas. A compensação emite um recibo ao cliente e um pagamento ao fornecedor com
            o meio «Compensação de saldos», liquidando primeiro os documentos mais antigos. No SAF-T aparece como mecanismo de pagamento «CS».
          </div>
          <div className="card flush mt">
            <DataTable
              rows={list}
              exportTitle="Encontro_de_contas"
              empty="Não há clientes que sejam também fornecedores (com o mesmo NIF)."
              onRow={(r: any) => pick(r.customerId)}
              columns={[
                { h: 'Entidade', r: (r: any) => r.customerName },
                { h: 'NIF', r: (r: any) => r.taxId },
                { h: 'A receber (cliente)', num: true, r: (r: any) => eur(r.receivable) },
                { h: 'A pagar (fornecedor)', num: true, r: (r: any) => eur(r.payable) },
                { h: 'Saldo líquido', num: true, r: (r: any) => <b>{eur(r.net)}</b> },
                { h: 'Compensável', num: true, r: (r: any) => (Number(r.compensable) ? <b style={{ color: 'var(--green, #2e7d32)' }}>{eur(r.compensable)}</b> : '—') },
              ]}
            />
          </div>
        </>
      )}
    </>
  );
}

function Compensate({ customerId }: { customerId: string }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data: cp } = useQuery({ queryKey: ['counterpart-full', customerId], queryFn: () => get('/netting/counterpart' + qs({ customerId })) });
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [notes, setNotes] = useState('');
  const [done, setDone] = useState<any>(null);
  useEffect(() => {
    if (cp?.compensable) setAmount(cp.compensable);
  }, [cp?.compensable]);
  if (!cp) return <div className="card muted">A carregar…</div>;
  if (!cp.customerId) return <div className="card">Este cliente não tem ficha de fornecedor com o mesmo NIF.</div>;
  const go = () =>
    run(async () => {
      const r = await post('/netting', { customerId: cp.customerId, supplierId: cp.supplierId, amount, date, notes });
      setDone(r);
      qc.invalidateQueries();
    }, 'Saldos compensados');
  const cols = (kind: 'c' | 's') => [
    { h: 'Documento', r: (d: any) => <Link to={kind === 'c' ? `/vendas/documentos/${d.id}` : `/compras/documentos/${d.id}`}>{d.fullNumber}</Link> },
    { h: 'Tipo', r: (d: any) => DOC_NAMES[d.documentType] ?? d.documentType },
    { h: 'Data', r: (d: any) => dmy(d.date) },
    { h: 'Vencimento', r: (d: any) => dmy(d.dueDate) },
    { h: 'Total', num: true, r: (d: any) => eur(d.grossTotal) },
    { h: 'Em aberto', num: true, r: (d: any) => <b>{eur(d.openAmount)}</b> },
  ];
  return (
    <>
      <div className="grid grid-kpi">
        <div className="card kpi">
          <div className="label">A receber de {cp.customerName}</div>
          <div className="value">{eur(cp.receivable)}</div>
          <div className="delta">
            <Link to={`/financeiro/receber/conta-corrente?id=${cp.customerId}&n=${encodeURIComponent(cp.customerName)}&conjunta=1`}>Conta conjunta →</Link>
          </div>
        </div>
        <div className="card kpi">
          <div className="label">A pagar a {cp.supplierName}</div>
          <div className="value">{eur(cp.payable)}</div>
        </div>
        <div className="card kpi">
          <div className="label">Saldo líquido</div>
          <div className="value">{eur(cp.net)}</div>
          <div className="delta">{Number(cp.net) >= 0 ? 'a entidade deve-nos' : 'devemos à entidade'}</div>
        </div>
        <div className="card kpi">
          <div className="label">Compensável</div>
          <div className="value">{eur(cp.compensable)}</div>
          <div className="delta">o menor dos dois saldos</div>
        </div>
      </div>
      {done ? (
        <div className="alert success mt">
          Compensados {eur(done.amount)}: recibo <b>{done.receipt.fullNumber}</b> ao cliente e pagamento <b>{done.payment.fullNumber}</b> ao fornecedor.{' '}
          <button className="btn small" onClick={() => setDone(null)}>
            OK
          </button>
        </div>
      ) : (
        Number(cp.compensable) > 0 && (
          <div className="card mt row" style={{ alignItems: 'flex-end', flexWrap: 'wrap', gap: 12 }}>
            <Field label="Valor a compensar">
              <input type="number" step="0.01" min="0" max={cp.compensable} value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: 140 }} />
            </Field>
            <Field label="Data">
              <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label="Observações" className="grow">
              <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: acordo de compensação de 20/12" />
            </Field>
            <button className="btn primary" disabled={busy || !(Number(amount) > 0) || Number(amount) > Number(cp.compensable)} onClick={go}>
              🔄 Compensar {eur(amount)}
            </button>
          </div>
        )
      )}
      <h2 className="mt">Contas a receber — {cp.customerName}</h2>
      <div className="card flush">
        <DataTable rows={cp.customerOpen} empty="Nada a receber." columns={cols('c')} exportTitle="A_receber" />
      </div>
      <h2 className="mt">Contas a pagar — {cp.supplierName}</h2>
      <div className="card flush">
        <DataTable rows={cp.supplierOpen} empty="Nada a pagar." columns={cols('s')} exportTitle="A_pagar" />
      </div>
    </>
  );
}
