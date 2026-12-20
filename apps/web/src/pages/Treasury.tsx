import { useSearchParams } from 'react-router-dom';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, post, put, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dmy, eur, today } from '../lib/format';
import { Badge, DataTable, Field, Modal, PageHead, Tabs, useAction, useForm } from '../components/ui';

const ORIGIN: Record<string, string> = {
  RECEIPT: 'Recibo',
  SALE: 'Venda a pronto',
  SUPPLIER_PAYMENT: 'Pagamento fornecedor',
  PAYROLL: 'Salários',
  TRANSFER: 'Transferência',
  MANUAL: 'Manual',
  STATEMENT: 'Extrato',
};

const signed = (v: unknown) => <span style={{ color: Number(v) < 0 ? 'var(--red)' : undefined }}>{eur(v)}</span>;

type TTab = 'contas' | 'movimentos' | 'conciliacao' | 'previsao';

export function Treasury() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as TTab) || 'contas';
  const setTab = (t: TTab) => setParams({ tab: t }, { replace: true });
  return (
    <>
      <PageHead title="Tesouraria" sub="Bancos e caixa, movimentos, conciliação bancária e previsão" />
      <Tabs
        tabs={[
          ['contas', 'Contas'],
          ['movimentos', 'Movimentos'],
          ['conciliacao', 'Conciliação bancária'],
          ['previsao', 'Previsão'],
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'contas' && <Accounts />}
      {tab === 'movimentos' && <Movements />}
      {tab === 'conciliacao' && <Reconciliation />}
      {tab === 'previsao' && <Forecast />}
    </>
  );
}

export function Accounts() {
  const { can } = useAuth();
  const [edit, setEdit] = useState<any>(null);
  const { data = [] } = useQuery({ queryKey: ['treasury-accounts'], queryFn: () => get('/treasury/accounts') });
  const total = data.filter((a: any) => a.active).reduce((s: number, a: any) => s + Number(a.balance), 0);
  return (
    <>
      <div className="grid grid-kpi">
        <div className="card kpi">
          <div className="label">Disponível total</div>
          <div className="value">{eur(total)}</div>
        </div>
        {data.map((a: any) => (
          <div key={a.id} className="card kpi" style={{ cursor: can('MANAGER') ? 'pointer' : undefined }} onClick={() => can('MANAGER') && setEdit(a)}>
            <div className="label">
              {a.type === 'CASH' ? 'Caixa' : 'Banco'} · {a.code} {a.isDefault && <Badge color="blue" label="Por omissão" />} {!a.active && <Badge label="Inativa" />}
            </div>
            <div className="value">{signed(a.balance)}</div>
            <div className="delta">
              {a.name}
              {a.type === 'BANK' && ` · ${a.unreconciled} por conciliar`}
            </div>
          </div>
        ))}
      </div>
      {can('MANAGER') && (
        <button className="btn mt" onClick={() => setEdit({})}>
          + Nova conta
        </button>
      )}
      {edit && <AccountForm initial={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function AccountForm({ initial, onClose }: { initial: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const f = useForm({ code: '', name: '', type: 'BANK', iban: '', swift: '', openingBalance: '0', openingDate: '', isDefault: false, active: true, ...initial });
  const save = () =>
    run(async () => {
      const { code, name, type, iban, swift, openingBalance, openingDate, isDefault, active } = f.values;
      const body = { code, name, type, iban, swift, openingBalance: String(openingBalance || 0), openingDate: openingDate || null, isDefault, active };
      if (initial.id) await put(`/treasury/accounts/${initial.id}`, body);
      else await post('/treasury/accounts', body);
      qc.invalidateQueries();
      onClose();
    }, 'Conta guardada');
  return (
    <Modal
      title={initial.id ? `Conta ${initial.code}` : 'Nova conta'}
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={busy || !f.values.code || !f.values.name} onClick={save}>
          Guardar
        </button>
      }
    >
      <div className="form-grid">
        <Field label="Código">
          <input {...f.bind('code')} />
        </Field>
        <Field label="Nome" className="span-2">
          <input {...f.bind('name')} />
        </Field>
        <Field label="Tipo">
          <select {...f.bind('type')}>
            <option value="BANK">Banco</option>
            <option value="CASH">Caixa</option>
          </select>
        </Field>
        <Field label="IBAN" className="span-2">
          <input {...f.bind('iban')} />
        </Field>
        <Field label="BIC/SWIFT">
          <input {...f.bind('swift')} />
        </Field>
        <Field label="Saldo inicial">
          <input inputMode="decimal" {...f.bind('openingBalance')} />
        </Field>
        <Field label="Data do saldo inicial">
          <input type="date" {...f.bind('openingDate')} />
        </Field>
        <label className="field check">
          <input type="checkbox" {...f.check('isDefault')} /> Conta por omissão (pagamentos não numerário)
        </label>
        <label className="field check">
          <input type="checkbox" {...f.check('active')} /> Ativa
        </label>
      </div>
    </Modal>
  );
}

export function Movements({ cash }: { cash?: boolean } = {}) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const [f, setF] = useState({ accountId: '', from: '', to: '', q: '', reconciled: '' });
  const [modal, setModal] = useState<'manual' | 'transfer' | null>(null);
  const { data: allAccounts = [] } = useQuery({ queryKey: ['treasury-accounts'], queryFn: () => get('/treasury/accounts') });
  // na caixa só aparecem as contas de caixa e, por omissão, a primeira
  const accounts = cash ? allAccounts.filter((a: any) => a.type === 'CASH') : allAccounts;
  const cashId = cash && !f.accountId ? accounts[0]?.id : undefined;
  const fq = cashId ? { ...f, accountId: cashId } : f;
  const { data } = useQuery({ queryKey: ['treasury-movements', fq], queryFn: () => get('/treasury/movements' + qs(fq)), enabled: !cash || !!fq.accountId });
  return (
    <>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="form-grid">
          <Field label="Conta">
            <select value={fq.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })}>
              {!cash && <option value="">Todas</option>}
              {accounts.map((a: any) => (
                <option key={a.id} value={a.id}>
                  {a.code} · {a.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="De">
            <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
          </Field>
          <Field label="Até">
            <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
          </Field>
          <Field label="Pesquisa">
            <input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
          </Field>
          <Field label="Conciliação">
            <select value={f.reconciled} onChange={(e) => setF({ ...f, reconciled: e.target.value })}>
              <option value="">Todos</option>
              <option value="0">Por conciliar</option>
              <option value="1">Conciliados</option>
            </select>
          </Field>
        </div>
        {can('MANAGER') && (
          <div className="row mt">
            <button className="btn" onClick={() => setModal('manual')}>
              + Movimento manual
            </button>
            <button className="btn" onClick={() => setModal('transfer')}>
              Transferência entre contas
            </button>
          </div>
        )}
      </div>
      <div className="card flush">
        <DataTable
          rows={data}
          columns={[
            { h: 'Data', r: (m: any) => dmy(m.date) },
            { h: 'Conta', r: (m: any) => m.accountCode },
            { h: 'Descrição', r: (m: any) => m.description },
            {
              h: 'Origem',
              r: (m: any) => (
                <span className="muted small">
                  {ORIGIN[m.originType]}
                  {m.category ? ` · ${m.category}` : ''}
                </span>
              ),
            },
            { h: 'Valor', num: true, r: (m: any) => signed(m.amount) },
            ...(f.accountId && !f.q && !f.reconciled ? [{ h: 'Saldo', num: true, r: (m: any) => (m.balance != null ? eur(m.balance) : '') }] : []),
            { h: '', r: (m: any) => (m.reconciled ? <Badge color="green" label="Conciliado" /> : null) },
            {
              h: ' ',
              r: (m: any) =>
                can('MANAGER') && ['MANUAL', 'STATEMENT', 'TRANSFER'].includes(m.originType) && !m.reconciled ? (
                  <button
                    className="btn small danger"
                    disabled={busy}
                    onClick={() =>
                      confirm('Apagar este movimento?') &&
                      run(async () => {
                        await del(`/treasury/movements/${m.id}`);
                        qc.invalidateQueries();
                      }, 'Movimento apagado')
                    }
                  >
                    Apagar
                  </button>
                ) : null,
            },
          ]}
        />
      </div>
      {modal === 'manual' && <ManualForm accounts={accounts} onClose={() => setModal(null)} />}
      {modal === 'transfer' && <TransferForm accounts={accounts} onClose={() => setModal(null)} />}
    </>
  );
}

function ManualForm({ accounts, onClose }: { accounts: any[]; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const f = useForm({ accountId: accounts[0]?.id ?? '', date: today(), description: '', direction: 'OUT', amount: '', category: '' });
  return (
    <Modal
      title="Movimento manual"
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy || !f.values.description || !Number(f.values.amount)}
          onClick={() =>
            run(async () => {
              const v = f.values;
              await post('/treasury/movements', {
                accountId: v.accountId,
                date: v.date,
                description: v.description,
                category: v.category,
                amount: String((v.direction === 'OUT' ? -1 : 1) * Math.abs(Number(v.amount))),
              });
              qc.invalidateQueries();
              onClose();
            }, 'Movimento registado')
          }
        >
          Registar
        </button>
      }
    >
      <div className="form-grid">
        <Field label="Conta">
          <select {...f.bind('accountId')}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} · {a.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Data">
          <input type="date" {...f.bind('date')} />
        </Field>
        <Field label="Sentido">
          <select {...f.bind('direction')}>
            <option value="OUT">Saída (pagamento)</option>
            <option value="IN">Entrada (recebimento)</option>
          </select>
        </Field>
        <Field label="Valor">
          <input inputMode="decimal" {...f.bind('amount')} />
        </Field>
        <Field label="Descrição" className="span-2">
          <input {...f.bind('description')} />
        </Field>
        <Field label="Categoria">
          <input list="treasury-cats" {...f.bind('category')} />
          <datalist id="treasury-cats">
            {['Rendas', 'Comunicações', 'Energia', 'Combustíveis', 'Comissões bancárias', 'Impostos (IVA)', 'Segurança Social', 'IRS retido', 'Outros'].map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </Field>
      </div>
    </Modal>
  );
}

function TransferForm({ accounts, onClose }: { accounts: any[]; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const f = useForm({
    fromAccountId: accounts.find((a) => a.type === 'CASH')?.id ?? '',
    toAccountId: accounts.find((a) => a.type === 'BANK')?.id ?? '',
    amount: '',
    date: today(),
    description: '',
  });
  return (
    <Modal
      title="Transferência entre contas"
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy || !Number(f.values.amount)}
          onClick={() =>
            run(async () => {
              await post('/treasury/transfers', { ...f.values, description: f.values.description || undefined });
              qc.invalidateQueries();
              onClose();
            }, 'Transferência registada')
          }
        >
          Registar
        </button>
      }
    >
      <div className="form-grid">
        {(['fromAccountId', 'toAccountId'] as const).map((k) => (
          <Field key={k} label={k === 'fromAccountId' ? 'De' : 'Para'}>
            <select {...f.bind(k)}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} · {a.name}
                </option>
              ))}
            </select>
          </Field>
        ))}
        <Field label="Valor">
          <input inputMode="decimal" {...f.bind('amount')} />
        </Field>
        <Field label="Data">
          <input type="date" {...f.bind('date')} />
        </Field>
        <Field label="Descrição" className="span-2">
          <input {...f.bind('description')} placeholder="Ex.: depósito de caixa" />
        </Field>
      </div>
    </Modal>
  );
}

export function Reconciliation() {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data: accounts = [] } = useQuery({ queryKey: ['treasury-accounts'], queryFn: () => get('/treasury/accounts') });
  const banks = accounts.filter((a: any) => a.type === 'BANK');
  const [accountId, setAccountId] = useState('');
  const acc = accountId || banks[0]?.id || '';
  const [pending, setPending] = useState(true);
  const [line, setLine] = useState<any>(null);
  const { data: lines } = useQuery({
    queryKey: ['statement', acc, pending],
    queryFn: () => get(`/treasury/accounts/${acc}/statement` + qs({ pending: pending ? 1 : undefined })),
    enabled: !!acc,
  });
  const importFile = (file: File) =>
    run(async () => {
      const buf = await file.arrayBuffer();
      let text = new TextDecoder('utf-8').decode(buf);
      if (text.includes('�')) text = new TextDecoder('windows-1252').decode(buf);
      const r = await post(`/treasury/accounts/${acc}/statement`, { csv: text });
      qc.invalidateQueries();
      return r;
    }).then((r: any) => r && alert(`${r.imported} linhas importadas, ${r.matched} conciliadas automaticamente.${r.errors.length ? `\n\nErros:\n${r.errors.join('\n')}` : ''}`));
  return (
    <>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="form-grid">
          <Field label="Conta bancária">
            <select value={acc} onChange={(e) => setAccountId(e.target.value)}>
              {banks.map((a: any) => (
                <option key={a.id} value={a.id}>
                  {a.code} · {a.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Importar extrato (CSV)">
            <input type="file" accept=".csv,.txt" onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} disabled={busy || !acc} />
          </Field>
          <label className="field check">
            <input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} /> Só linhas por conciliar
          </label>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <button
              className="btn"
              disabled={busy || !acc}
              onClick={() =>
                run(async () => {
                  const r = await post(`/treasury/accounts/${acc}/auto-match`);
                  qc.invalidateQueries();
                  return r;
                }).then((r: any) => r && alert(`${r.matched} linhas conciliadas.`))
              }
            >
              Conciliar automaticamente
            </button>
          </div>
        </div>
        <p className="muted small" style={{ marginBottom: 0 }}>
          Colunas reconhecidas: Data; Descrição; Valor (ou Débito e Crédito); Saldo. A conciliação automática junta linhas e movimentos com o mesmo valor e datas até 5 dias de
          diferença.
        </p>
      </div>
      <div className="card flush">
        <DataTable
          rows={lines}
          empty={pending ? 'Tudo conciliado' : 'Sem linhas de extrato'}
          onRow={(l: any) => !l.matchedMovementId && setLine(l)}
          columns={[
            { h: 'Data', r: (l: any) => dmy(l.date) },
            { h: 'Descrição (banco)', r: (l: any) => l.description },
            { h: 'Valor', num: true, r: (l: any) => signed(l.amount) },
            {
              h: 'Movimento',
              r: (l: any) =>
                l.matchedMovementId ? (
                  <span className="muted small">
                    {dmy(l.movementDate)} · {l.movementDescription}
                  </span>
                ) : (
                  <Badge color="orange" label="Por conciliar" />
                ),
            },
            {
              h: '',
              r: (l: any) =>
                l.matchedMovementId ? (
                  <button
                    className="btn small"
                    onClick={(e) => {
                      e.stopPropagation();
                      run(async () => {
                        await post(`/treasury/statement-lines/${l.id}/unmatch`);
                        qc.invalidateQueries();
                      });
                    }}
                  >
                    Desfazer
                  </button>
                ) : null,
            },
          ]}
        />
      </div>
      {line && <MatchModal line={line} onClose={() => setLine(null)} />}
    </>
  );
}

function MatchModal({ line, onClose }: { line: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [category, setCategory] = useState('');
  const { data } = useQuery({ queryKey: ['suggestions', line.id], queryFn: () => get(`/treasury/statement-lines/${line.id}/suggestions`) });
  const done = () => {
    qc.invalidateQueries();
    onClose();
  };
  return (
    <Modal wide title={`Conciliar · ${dmy(line.date)} · ${line.description} · ${eur(line.amount)}`} onClose={onClose}>
      <h3>Movimentos registados</h3>
      <DataTable
        rows={data}
        empty="Nenhum movimento por conciliar nesta conta"
        columns={[
          { h: 'Data', r: (m: any) => dmy(m.date) },
          { h: 'Descrição', r: (m: any) => m.description },
          { h: 'Valor', num: true, r: (m: any) => signed(m.amount) },
          { h: '', r: (m: any) => (m.sameAmount ? <Badge color="green" label="Mesmo valor" /> : null) },
          {
            h: ' ',
            r: (m: any) => (
              <button
                className="btn small primary"
                disabled={busy || !m.sameAmount}
                onClick={() =>
                  run(async () => {
                    await post(`/treasury/statement-lines/${line.id}/match`, { movementId: m.id });
                    done();
                  }, 'Conciliado')
                }
              >
                Conciliar
              </button>
            ),
          },
        ]}
      />
      <h3 className="mt">Ou criar o movimento a partir do extrato</h3>
      <div className="row">
        <input style={{ maxWidth: 260 }} placeholder="Categoria (ex.: Comissões bancárias)" value={category} onChange={(e) => setCategory(e.target.value)} />
        <button
          className="btn"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await post(`/treasury/statement-lines/${line.id}/create-movement`, { category });
              done();
            }, 'Movimento criado e conciliado')
          }
        >
          Criar movimento
        </button>
        <button
          className="btn danger"
          disabled={busy}
          onClick={() =>
            confirm('Apagar esta linha do extrato?') &&
            run(async () => {
              await del(`/treasury/statement-lines/${line.id}`);
              done();
            })
          }
        >
          Apagar linha
        </button>
      </div>
    </Modal>
  );
}

export function Forecast() {
  const [weeks, setWeeks] = useState(12);
  const [open, setOpen] = useState<number | null>(null);
  const { data } = useQuery({ queryKey: ['forecast', weeks], queryFn: () => get(`/treasury/forecast?weeks=${weeks}`) });
  const min = data ? Math.min(...data.weeks.map((w: any) => Number(w.closing))) : 0;
  return (
    <>
      <div className="grid grid-kpi">
        <div className="card kpi">
          <div className="label">Saldo atual</div>
          <div className="value">{signed(data?.openingBalance)}</div>
        </div>
        <div className="card kpi">
          <div className="label">Saldo previsto ao fim de {weeks} semanas</div>
          <div className="value">{signed(data?.weeks.at(-1)?.closing)}</div>
        </div>
        <div className="card kpi">
          <div className="label">Saldo mínimo previsto</div>
          <div className="value">{signed(min)}</div>
          <div className="delta">{min < 0 ? '⚠ Necessidade de tesouraria' : 'Sem saldo negativo'}</div>
        </div>
      </div>
      <div className="card flush mt">
        <div className="row" style={{ padding: '12px 16px', justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>Por semana</h2>
          <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} style={{ width: 'auto' }} aria-label="Horizonte">
            {[4, 8, 12, 26].map((w) => (
              <option key={w} value={w}>
                {w} semanas
              </option>
            ))}
          </select>
        </div>
        <DataTable
          rows={data?.weeks}
          onRow={(w: any) => setOpen(open === w.week ? null : w.week)}
          columns={[
            { h: 'Semana', r: (w: any) => `${dmy(w.from)} – ${dmy(w.to)}` },
            { h: 'Recebimentos', num: true, r: (w: any) => eur(w.inflow) },
            { h: 'Pagamentos', num: true, r: (w: any) => eur(w.outflow) },
            { h: 'Saldo final', num: true, r: (w: any) => <strong>{signed(w.closing)}</strong> },
            { h: '', r: (w: any) => (Number(w.closing) < 0 ? <Badge color="red" label="Negativo" /> : `${w.items.length} itens`) },
          ]}
        />
      </div>
      {open != null && data && (
        <div className="card flush mt">
          <h2>Detalhe da semana {open}</h2>
          <DataTable
            rows={data.weeks[open - 1].items}
            empty="Sem movimentos previstos"
            columns={[
              { h: 'Data', r: (i: any) => dmy(i.date) },
              { h: 'Tipo', r: (i: any) => i.kind },
              { h: 'Descrição', r: (i: any) => i.label },
              { h: 'Valor', num: true, r: (i: any) => signed(i.amount) },
            ]}
          />
        </div>
      )}
      <p className="muted small">
        Previsão: faturas de clientes e de fornecedores em aberto por data de vencimento (as vencidas entram na semana atual) e salários estimados pelo último processamento, no fim
        de cada mês.
      </p>
    </>
  );
}
