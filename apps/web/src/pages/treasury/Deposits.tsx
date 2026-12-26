import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post, qs } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { dmy, eur, today } from '../../lib/format';
import { Kpi, KpiGrid } from '../../components/charts';
import { Badge, DataTable, Empty, Field, Modal, Tabs, useAction } from '../../components/ui';

const CHQ_STATUS: Record<string, [string, string]> = { C: ['Em carteira', 'amber'], D: ['Depositado', 'green'], A: ['Anulado', 'red'] };

/**
 * Folha de caixa para depósito: numerário recebido e cheques do dia (e os cheques em carteira com data até esse dia),
 * levados ao banco num depósito que passa os valores da caixa para a conta bancária.
 */
export function DepositSheet() {
  const [tab, setTab] = useState<'folha' | 'depositos'>('folha');
  return (
    <>
      <Tabs
        tabs={[
          ['folha', '🧾 Folha de caixa do dia'],
          ['depositos', '🏦 Depósitos feitos'],
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'folha' ? <Sheet onDone={() => setTab('depositos')} /> : <DepositList />}
    </>
  );
}

function Sheet({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [date, setDate] = useState(today());
  const { data: s } = useQuery({ queryKey: ['deposit-sheet', date], queryFn: () => get<any>(`/treasury/deposit-sheet${qs({ date })}`) });
  const { data: accounts = [] } = useQuery({ queryKey: ['treasury-accounts'], queryFn: () => get<any[]>('/treasury/accounts') });
  const banks = accounts.filter((a) => a.type === 'BANK' && a.active);
  const [bank, setBank] = useState('');
  const [ref, setRef] = useState('');
  const [cashSel, setCashSel] = useState<Set<string>>(new Set());
  const [chqSel, setChqSel] = useState<Set<string>>(new Set());
  // por omissão vai tudo o que está por depositar até à data
  useEffect(() => {
    if (!s) return;
    setCashSel(new Set(s.cash.map((m: any) => m.id)));
    setChqSel(new Set(s.cheques.map((c: any) => c.id)));
  }, [s]);
  useEffect(() => {
    if (!bank && banks.length) setBank((banks.find((b) => b.isDefault) ?? banks[0]).id);
  }, [banks, bank]);
  const cashTotal = useMemo(() => (s?.cash ?? []).filter((m: any) => cashSel.has(m.id)).reduce((a: number, m: any) => a + Number(m.amount), 0), [s, cashSel]);
  const chqTotal = useMemo(() => (s?.cheques ?? []).filter((c: any) => chqSel.has(c.id)).reduce((a: number, c: any) => a + Number(c.amount), 0), [s, chqSel]);
  const toggle = (set: Set<string>, setter: (v: Set<string>) => void, id: string) => {
    const n = new Set(set);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setter(n);
  };
  if (!s) return null;
  const check = (set: Set<string>, setter: (v: Set<string>) => void) => ({
    h: '',
    w: 36,
    r: (r: any) => <input type="checkbox" checked={set.has(r.id)} onChange={() => toggle(set, setter, r.id)} aria-label="Incluir no depósito" />,
  });
  const deposit = () =>
    run(async () => {
      if (!bank) throw new Error('Escolha o banco onde vai depositar');
      await post('/treasury/deposits', { date, accountId: bank, movementIds: [...cashSel], chequeIds: [...chqSel], bankReference: ref.trim() || undefined });
      qc.invalidateQueries();
      setRef('');
      onDone();
    }, 'Depósito registado: os valores passaram da caixa para o banco');
  return (
    <>
      <div className="row wrap mt-s" style={{ gap: 12, alignItems: 'flex-end' }}>
        <Field label="Dia">
          <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value || today())} />
        </Field>
        <span className="muted small">
          Caixa: {s.cashAccount.code} · {s.cashAccount.name}
        </span>
      </div>
      <KpiGrid>
        <Kpi label="Numerário a depositar" value={cashTotal} fmt={eur} sub={`${cashSel.size} de ${s.cash.length} recebimento(s)`} />
        <Kpi label="Cheques a depositar" value={chqTotal} fmt={eur} sub={`${chqSel.size} de ${s.cheques.length} cheque(s)`} />
        <Kpi label="Total do depósito" value={cashTotal + chqTotal} fmt={eur} tone="good" />
        <Kpi
          label="Cheques pré-datados em carteira"
          value={s.predated.reduce((a: number, c: any) => a + Number(c.amount), 0)}
          fmt={eur}
          sub={`${s.predated.length} cheque(s) para depois de ${dmy(date)}`}
        />
      </KpiGrid>

      <h3 className="mt">💶 Numerário</h3>
      <p className="muted small">Recebimentos em numerário (recibos e vendas a pronto) ainda não depositados, até {dmy(date)}.</p>
      <DataTable
        rows={s.cash}
        empty="Sem numerário por depositar."
        exportTitle={`Folha de caixa ${dmy(date)} — numerário`}
        columns={[
          check(cashSel, setCashSel),
          { h: 'Data', r: (m: any) => <span className={m.date < date ? 'text-warn' : ''}>{dmy(m.date)}</span> },
          { h: 'Documento', r: (m: any) => m.reference },
          { h: 'Descrição', r: (m: any) => m.description },
          { h: 'Valor', num: true, r: (m: any) => eur(m.amount) },
        ]}
      />

      <h3 className="mt">🧾 Cheques</h3>
      <p className="muted small">Cheques recebidos no dia e cheques em carteira com data até {dmy(date)}.</p>
      <DataTable
        rows={s.cheques}
        empty="Sem cheques para depositar."
        exportTitle={`Folha de caixa ${dmy(date)} — cheques`}
        columns={[
          check(chqSel, setChqSel),
          { h: 'Data do cheque', r: (c: any) => dmy(c.chequeDate) },
          { h: 'Banco', r: (c: any) => c.bank },
          { h: 'N.º', r: (c: any) => c.number },
          { h: 'Cliente', r: (c: any) => c.customerName },
          { h: 'Documento', r: (c: any) => c.originNumber },
          { h: 'Valor', num: true, r: (c: any) => eur(c.amount) },
        ]}
      />

      {s.predated.length > 0 && (
        <>
          <h3 className="mt">📅 Pré-datados (ficam em carteira)</h3>
          <DataTable
            rows={s.predated}
            exportTitle="Cheques pré-datados"
            columns={[
              { h: 'Data do cheque', r: (c: any) => dmy(c.chequeDate) },
              { h: 'Banco', r: (c: any) => c.bank },
              { h: 'N.º', r: (c: any) => c.number },
              { h: 'Cliente', r: (c: any) => c.customerName },
              { h: 'Documento', r: (c: any) => c.originNumber },
              { h: 'Valor', num: true, r: (c: any) => eur(c.amount) },
            ]}
          />
        </>
      )}

      <div className="card mt">
        <div className="row wrap" style={{ gap: 12, alignItems: 'flex-end' }}>
          <Field label="Depositar no banco">
            <select value={bank} onChange={(e) => setBank(e.target.value)}>
              <option value="">Escolha o banco…</option>
              {banks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                  {b.iban ? ` · …${b.iban.slice(-4)}` : ''}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Referência do talão (opcional)">
            <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="n.º do talão de depósito" />
          </Field>
          <div className="grow" />
          <button className="btn primary" disabled={busy || cashTotal + chqTotal <= 0 || !bank} onClick={deposit}>
            Registar depósito de {eur(cashTotal + chqTotal)}
          </button>
        </div>
      </div>
    </>
  );
}

function DepositList() {
  const [open, setOpen] = useState<string | null>(null);
  const { data } = useQuery({ queryKey: ['deposits'], queryFn: () => get<any[]>('/treasury/deposits') });
  return (
    <>
      <DataTable
        rows={data}
        empty="Ainda não há depósitos."
        onRow={(d: any) => setOpen(d.id)}
        exportTitle="Depósitos"
        columns={[
          { h: 'N.º', r: (d: any) => d.fullNumber },
          { h: 'Data', r: (d: any) => dmy(d.date) },
          { h: 'Banco', r: (d: any) => d.bank },
          { h: 'Talão', r: (d: any) => d.bankReference || '—' },
          { h: 'Numerário', num: true, r: (d: any) => eur(d.cashAmount) },
          { h: 'Cheques', num: true, r: (d: any) => eur(d.chequesAmount) },
          { h: 'Total', num: true, r: (d: any) => <strong>{eur(d.total)}</strong> },
          { h: 'Estado', r: (d: any) => (d.status === 'A' ? <Badge color="" label="Anulado" /> : <Badge color="green" label="Depositado" />) },
        ]}
      />
      {open && <DepositView id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function DepositView({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { data: d } = useQuery({ queryKey: ['deposit', id], queryFn: () => get<any>(`/treasury/deposits/${id}`) });
  if (!d) return null;
  return (
    <Modal
      wide
      title={`🏦 Depósito ${d.fullNumber}`}
      onClose={onClose}
      footer={
        <>
          {can('MANAGER') && d.status !== 'A' && (
            <button
              className="btn danger"
              disabled={busy}
              onClick={() =>
                window.confirm('Anular o depósito? O numerário volta à caixa e os cheques voltam à carteira.') &&
                run(async () => {
                  await post(`/treasury/deposits/${id}/cancel`, {});
                  qc.invalidateQueries();
                  onClose();
                }, 'Depósito anulado')
              }
            >
              Anular depósito
            </button>
          )}
          <div className="grow" />
          <button className="btn" onClick={() => window.print()}>
            🖨 Imprimir folha
          </button>
        </>
      }
    >
      <p className="muted">
        {dmy(d.date)} · {d.bank}
        {d.iban ? ` · ${d.iban}` : ''}
        {d.bankReference ? ` · talão ${d.bankReference}` : ''}
        {d.status === 'A' ? ' · ANULADO' : ''}
      </p>
      <KpiGrid>
        <Kpi label="Numerário" value={Number(d.cashAmount)} fmt={eur} />
        <Kpi label="Cheques" value={Number(d.chequesAmount)} fmt={eur} sub={`${d.cheques.length} cheque(s)`} />
        <Kpi label="Total depositado" value={Number(d.total)} fmt={eur} tone="good" />
      </KpiGrid>
      <h3 className="mt-s">Numerário</h3>
      {d.cash.length ? (
        <DataTable
          rows={d.cash}
          exportTitle={`Depósito ${d.fullNumber} — numerário`}
          columns={[
            { h: 'Data', r: (m: any) => dmy(m.date) },
            { h: 'Documento', r: (m: any) => m.reference },
            { h: 'Descrição', r: (m: any) => m.description },
            { h: 'Valor', num: true, r: (m: any) => eur(m.amount) },
          ]}
        />
      ) : (
        <Empty>Sem numerário.</Empty>
      )}
      <h3 className="mt-s">Cheques</h3>
      {d.cheques.length ? (
        <DataTable
          rows={d.cheques}
          exportTitle={`Depósito ${d.fullNumber} — cheques`}
          columns={[
            { h: 'Data do cheque', r: (c: any) => dmy(c.chequeDate) },
            { h: 'Banco', r: (c: any) => c.bank },
            { h: 'N.º', r: (c: any) => c.number },
            { h: 'Cliente', r: (c: any) => c.customerName },
            { h: 'Documento', r: (c: any) => c.originNumber },
            { h: 'Valor', num: true, r: (c: any) => eur(c.amount) },
          ]}
        />
      ) : (
        <Empty>Sem cheques.</Empty>
      )}
    </Modal>
  );
}

/** Cheques recebidos: em carteira (a depositar ou pré-datados), depositados e anulados */
export function Cheques() {
  const [status, setStatus] = useState<'C' | 'D' | 'A' | 'ALL'>('C');
  const { data } = useQuery({ queryKey: ['cheques', status], queryFn: () => get<any[]>(`/treasury/cheques${qs({ status })}`) });
  const t = today();
  const rows = data ?? [];
  const due = rows.filter((c) => c.status === 'C' && c.chequeDate <= t);
  const later = rows.filter((c) => c.status === 'C' && c.chequeDate > t);
  const sum = (l: any[]) => l.reduce((a, c) => a + Number(c.amount), 0);
  return (
    <>
      <Tabs
        tabs={[
          ['C', 'Em carteira'],
          ['D', 'Depositados'],
          ['A', 'Anulados'],
          ['ALL', 'Todos'],
        ]}
        value={status}
        onChange={setStatus}
      />
      {status === 'C' && (
        <KpiGrid>
          <Kpi label="Em carteira" value={sum(rows)} fmt={eur} sub={`${rows.length} cheque(s)`} />
          <Kpi label="Já podem ser depositados" value={sum(due)} fmt={eur} sub={`${due.length} cheque(s) com data até hoje`} tone={due.length ? 'warn' : undefined} />
          <Kpi label="Pré-datados" value={sum(later)} fmt={eur} sub={`${later.length} cheque(s) para datas futuras`} />
        </KpiGrid>
      )}
      <DataTable
        rows={data}
        empty="Sem cheques."
        exportTitle="Cheques"
        rowClass={(c: any) => (c.status === 'C' && c.chequeDate <= t ? 'row-due' : '')}
        columns={[
          { h: 'Data do cheque', r: (c: any) => dmy(c.chequeDate) },
          { h: 'Recebido em', r: (c: any) => dmy(c.receivedDate) },
          { h: 'Banco', r: (c: any) => c.bank },
          { h: 'N.º', r: (c: any) => c.number },
          { h: 'Cliente', r: (c: any) => c.customerName },
          { h: 'Documento', r: (c: any) => c.originNumber },
          { h: 'Valor', num: true, r: (c: any) => eur(c.amount) },
          {
            h: 'Estado',
            r: (c: any) => {
              const [l, col] = CHQ_STATUS[c.status] ?? [c.status, ''];
              const label = c.status === 'C' ? (c.chequeDate > t ? 'Pré-datado' : 'A depositar') : c.status === 'D' && c.depositNumber ? `${l} (${c.depositNumber})` : l;
              return <Badge color={c.status === 'C' && c.chequeDate > t ? 'blue' : col} label={label} />;
            },
          },
        ]}
      />
    </>
  );
}
