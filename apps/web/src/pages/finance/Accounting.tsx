import { Fragment, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { del, post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { dmy, eur, today } from '../../lib/format';
import { DataTable, Field, Loading, Modal, useAction } from '../../components/ui';
import { Change, FinHead, Money, MONTHS, n, Note, pctTxt, thisYear, useFin, usePeriod, YearSelect } from './common';

const SRC: Record<string, string> = {
  SALE: 'Venda',
  IMPORT: 'Documento importado',
  PURCHASE: 'Compra',
  TREASURY: 'Tesouraria',
  RECEIPT: 'Recibo',
  SUPPLIER_PAYMENT: 'Pagamento',
  PAYROLL: 'Salários',
  STOCK: 'Regularização de stock',
  MANUAL: 'Lançamento manual',
  ASSET: 'Imobilizado',
  DEPRECIATION: 'Depreciação',
  OPENING: 'Saldo inicial',
};

/** Extrato de uma conta (razão) */
function AccountLedger({ account, name, from, to, onClose }: { account: string; name?: string; from: string; to: string; onClose: () => void }) {
  const { data } = useFin(`/finance/accounting/ledger/${account}`, { from, to });
  return (
    <Modal title={`Extrato da conta ${account}${name ? ` · ${name}` : ''}`} onClose={onClose} wide>
      {!data ? (
        <Loading />
      ) : (
        <>
          <div className="muted" style={{ marginBottom: 8 }}>
            {dmy(from)} a {dmy(to)} · saldo inicial <Money v={data.opening} /> · saldo final <Money v={data.closing} strong />
          </div>
          <DataTable
            rows={data.rows}
            exportTitle={`Extrato ${account}`}
            columns={[
              { h: 'Data', r: (r: any) => dmy(r.dt) },
              { h: 'Diário', r: (r: any) => r.jr },
              { h: 'Documento', r: (r: any) => r.ref },
              { h: 'Conta', r: (r: any) => r.acc },
              { h: 'Descrição', r: (r: any) => r.descr },
              { h: 'Débito', r: (r: any) => (r.debit ? eur(r.debit) : ''), num: true },
              { h: 'Crédito', r: (r: any) => (r.credit ? eur(r.credit) : ''), num: true },
              { h: 'Saldo', r: (r: any) => <Money v={r.balance} />, num: true },
            ]}
          />
        </>
      )}
    </Modal>
  );
}

// ───────────── Plano de contas e parâmetros ─────────────

export function ChartOfAccounts() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { data: chart } = useFin<any[]>('/finance/accounting/chart');
  const { data: settings } = useFin('/finance/accounting/settings');
  const { data: cats } = useFin<any[]>('/finance/accounting/categories');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<any>(null);
  const [s, setS] = useState<any>(null);
  const [map, setMap] = useState<Record<string, string> | null>(null);
  const rows = useMemo(() => (chart ?? []).filter((a) => !q || a.code.startsWith(q) || a.name.toLowerCase().includes(q.toLowerCase())), [chart, q]);
  const st = s ?? settings;
  const mp = map ?? Object.fromEntries((cats ?? []).map((c) => [c.category, c.account]));
  const refresh = () => qc.invalidateQueries({ queryKey: ['fin'] });
  return (
    <>
      <FinHead
        title="📚 Plano de contas"
        sub="Plano SNC, parâmetros fiscais e contas das categorias de tesouraria. A contabilidade é gerada automaticamente a partir dos documentos."
      />
      {st && (
        <section className="card" style={{ marginBottom: 16 }}>
          <h3 style={{ marginTop: 0 }}>Parâmetros fiscais</h3>
          <div className="form-grid">
            <Field label="Periodicidade do IVA">
              <select value={st.vatPeriod} onChange={(e) => setS({ ...st, vatPeriod: e.target.value })} disabled={!can('MANAGER')}>
                <option value="QUARTERLY">Trimestral</option>
                <option value="MONTHLY">Mensal</option>
              </select>
            </Field>
            <Field label="Taxa de IRC (%)">
              <input value={st.ircRate} onChange={(e) => setS({ ...st, ircRate: e.target.value })} disabled={!can('MANAGER')} />
            </Field>
            <Field label="PME: taxa reduzida (%)">
              <input value={st.smeRate} onChange={(e) => setS({ ...st, smeRate: e.target.value })} disabled={!can('MANAGER') || !st.isSme} />
            </Field>
            <Field label="PME: matéria coletável até (€)">
              <input value={st.smeLimit} onChange={(e) => setS({ ...st, smeLimit: e.target.value })} disabled={!can('MANAGER') || !st.isSme} />
            </Field>
            <Field label="Derrama municipal (%)">
              <input value={st.derramaPct} onChange={(e) => setS({ ...st, derramaPct: e.target.value })} disabled={!can('MANAGER')} />
            </Field>
            <Field label="IRC do ano anterior (para os pagamentos por conta)">
              <input value={st.lastYearIrc} onChange={(e) => setS({ ...st, lastYearIrc: e.target.value })} disabled={!can('MANAGER')} />
            </Field>
            <label className="check" style={{ alignSelf: 'end' }}>
              <input type="checkbox" checked={!!st.isSme} onChange={(e) => setS({ ...st, isSme: e.target.checked })} disabled={!can('MANAGER')} /> Empresa PME (taxa reduzida)
            </label>
          </div>
          {can('MANAGER') && s && (
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const { vatPeriod, isSme, ircRate, smeRate, smeLimit, derramaPct, lastYearIrc } = s;
                  await put('/finance/accounting/settings', {
                    vatPeriod,
                    isSme,
                    ircRate: String(ircRate),
                    smeRate: String(smeRate),
                    smeLimit: String(smeLimit),
                    derramaPct: String(derramaPct),
                    lastYearIrc: String(lastYearIrc),
                  });
                  setS(null);
                  refresh();
                }, 'Parâmetros gravados')
              }
            >
              Gravar parâmetros
            </button>
          )}
          <div className="muted small" style={{ marginTop: 8 }}>
            Valores por omissão: IRC 19%, PME 15% nos primeiros 50 000 €, derrama 1,5%. Confirme-os com o seu contabilista.
          </div>
        </section>
      )}
      {cats && (
        <section className="card" style={{ marginBottom: 16 }}>
          <h3 style={{ marginTop: 0 }}>Contas das categorias de tesouraria</h3>
          <div className="muted small" style={{ marginBottom: 8 }}>
            Os movimentos manuais e de extrato bancário são lançados na conta da sua categoria (sem conta: 278 — outros devedores e credores).
          </div>
          <DataTable
            rows={cats}
            noExport
            columns={[
              { h: 'Categoria', r: (c: any) => c.category || <span className="muted">(sem categoria)</span> },
              { h: 'Movimentos', r: (c: any) => c.uses, num: true },
              { h: 'Total', r: (c: any) => <Money v={c.total} />, num: true },
              {
                h: 'Conta',
                r: (c: any) => (
                  <input
                    style={{ width: 90 }}
                    value={mp[c.category] ?? ''}
                    disabled={!can('MANAGER')}
                    onChange={(e) => setMap({ ...mp, [c.category]: e.target.value.replace(/\D/g, '') })}
                  />
                ),
              },
              { h: '', r: (c: any) => <span className="muted small">{chart?.find((a) => a.code === mp[c.category])?.name}</span> },
            ]}
          />
          {map && (
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await put('/finance/accounting/settings', { categoryAccounts: Object.fromEntries(Object.entries(map).filter(([k, v]) => k && v)) });
                  setMap(null);
                  refresh();
                }, 'Contas gravadas')
              }
            >
              Gravar contas
            </button>
          )}
        </section>
      )}
      <section className="card">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
          <input placeholder="Procurar conta…" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 260 }} />
          {can('MANAGER') && (
            <button className="btn primary" onClick={() => setEdit({ code: '', name: '', variablePct: '', active: true, isNew: true })}>
              + Nova subconta
            </button>
          )}
        </div>
        <DataTable
          rows={chart ? rows : undefined}
          onRow={can('MANAGER') ? (a: any) => setEdit({ ...a, variablePct: a.variablePct ?? '' }) : undefined}
          columns={[
            { h: 'Conta', r: (a: any) => <span style={{ paddingLeft: (a.code.length - 1) * 12, fontWeight: a.code.length <= 2 ? 600 : undefined }}>{a.code}</span> },
            { h: 'Descrição', r: (a: any) => <span style={{ fontWeight: a.code.length <= 2 ? 600 : undefined }}>{a.name}</span> },
            { h: '% variável', r: (a: any) => (a.variablePct == null ? '' : pctTxt(n(a.variablePct), 0)), num: true },
            { h: '', r: (a: any) => (a.active ? '' : <span className="muted">inativa</span>) },
          ]}
        />
      </section>
      {edit && (
        <Modal
          title={edit.isNew ? 'Nova subconta' : `Conta ${edit.code}`}
          onClose={() => setEdit(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await post('/finance/accounting/chart', {
                    code: edit.code,
                    name: edit.name,
                    variablePct: edit.variablePct === '' ? null : String(edit.variablePct),
                    active: edit.active,
                  });
                  setEdit(null);
                  refresh();
                }, 'Conta gravada')
              }
            >
              Gravar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Código">
              <input value={edit.code} disabled={!edit.isNew} onChange={(e) => setEdit({ ...edit, code: e.target.value.replace(/\D/g, '') })} placeholder="ex.: 6221" />
            </Field>
            <Field label="Descrição" className="span-2">
              <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label="% variável (gastos)">
              <input value={edit.variablePct} onChange={(e) => setEdit({ ...edit, variablePct: e.target.value })} placeholder="herda da conta-mãe" />
            </Field>
            <label className="check">
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Ativa
            </label>
          </div>
          {edit.isNew && <div className="muted small">A subconta tem de começar pelo código de uma conta existente (ex.: 6221 dentro de 622).</div>}
        </Modal>
      )}
    </>
  );
}

// ───────────── Lançamentos manuais ─────────────

type Line = { account: string; debit: string; credit: string; description: string };
const blank = (): Line => ({ account: '', debit: '', credit: '', description: '' });

export function JournalEntries() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const [year, setYear] = useState(thisYear());
  const { data } = useFin<any[]>('/finance/accounting/entries', { year });
  const { data: chart } = useFin<any[]>('/finance/accounting/chart');
  const [edit, setEdit] = useState<any>(null);
  const leaf = (code: string) => !!chart?.some((a) => a.code === code) && !chart?.some((a) => a.code !== code && a.code.startsWith(code));
  const td = edit ? edit.lines.reduce((a: number, l: Line) => a + n(l.debit.replace(',', '.')), 0) : 0;
  const tc = edit ? edit.lines.reduce((a: number, l: Line) => a + n(l.credit.replace(',', '.')), 0) : 0;
  const setLine = (i: number, k: keyof Line, v: string) => setEdit({ ...edit, lines: edit.lines.map((l: Line, j: number) => (j === i ? { ...l, [k]: v } : l)) });
  return (
    <>
      <FinHead
        title="✍️ Lançamentos"
        sub="Lançamentos manuais (regularizações, acréscimos e diferimentos, capital, saldos de abertura). Os documentos do programa são lançados automaticamente."
      >
        <YearSelect value={year} onChange={setYear} />
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setEdit({ date: today(), journal: 'OPD', description: '', lines: [blank(), blank()] })}>
            + Novo lançamento
          </button>
        )}
      </FinHead>
      <div className="card">
        <DataTable
          rows={data}
          empty="Sem lançamentos manuais neste ano."
          onRow={
            can('MANAGER')
              ? (e: any) =>
                  setEdit({
                    ...e,
                    lines: e.lines.map((l: any) => ({
                      account: l.account,
                      debit: n(l.debit) ? String(n(l.debit)) : '',
                      credit: n(l.credit) ? String(n(l.credit)) : '',
                      description: l.description,
                    })),
                  })
              : undefined
          }
          columns={[
            { h: 'N.º', r: (e: any) => `${e.journal} ${e.number}` },
            { h: 'Data', r: (e: any) => dmy(e.date) },
            { h: 'Descrição', r: (e: any) => e.description },
            { h: 'Contas', r: (e: any) => e.lines.map((l: any) => l.account).join(', ') },
            { h: 'Valor', r: (e: any) => eur(e.total), num: true },
          ]}
        />
      </div>
      {edit && (
        <Modal
          wide
          title={edit.id ? `Lançamento ${edit.journal} ${edit.number}` : 'Novo lançamento'}
          onClose={() => setEdit(null)}
          footer={
            <>
              {edit.id && (
                <button
                  className="btn danger"
                  disabled={busy}
                  onClick={() =>
                    confirm('Apagar este lançamento?') &&
                    run(async () => {
                      await del(`/finance/accounting/entries/${edit.id}`);
                      setEdit(null);
                      qc.invalidateQueries({ queryKey: ['fin'] });
                    }, 'Lançamento apagado')
                  }
                >
                  Apagar
                </button>
              )}
              <button
                className="btn primary"
                disabled={busy || Math.abs(td - tc) > 0.005 || td === 0}
                onClick={() =>
                  run(async () => {
                    const body = {
                      date: edit.date,
                      journal: edit.journal,
                      description: edit.description,
                      lines: edit.lines
                        .filter((l: Line) => l.account && (n(l.debit.replace(',', '.')) || n(l.credit.replace(',', '.'))))
                        .map((l: Line) => ({
                          account: l.account,
                          debit: l.debit ? String(n(l.debit.replace(',', '.'))) : undefined,
                          credit: l.credit ? String(n(l.credit.replace(',', '.'))) : undefined,
                          description: l.description,
                        })),
                    };
                    if (edit.id) await put(`/finance/accounting/entries/${edit.id}`, body);
                    else await post('/finance/accounting/entries', body);
                    setEdit(null);
                    qc.invalidateQueries({ queryKey: ['fin'] });
                  }, 'Lançamento gravado')
                }
              >
                Gravar
              </button>
            </>
          }
        >
          <div className="form-grid">
            <Field label="Data">
              <input type="date" value={edit.date} onChange={(e) => setEdit({ ...edit, date: e.target.value })} />
            </Field>
            <Field label="Diário">
              <select value={edit.journal} onChange={(e) => setEdit({ ...edit, journal: e.target.value })}>
                <option value="OPD">Operações diversas</option>
                <option value="ABE">Abertura</option>
                <option value="CXB">Caixa e bancos</option>
                <option value="SAL">Salários</option>
              </select>
            </Field>
            <Field label="Descrição" className="span-2">
              <input value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
            </Field>
          </div>
          <div className="table-wrap">
            <table className="compact">
              <thead>
                <tr>
                  <th>Conta</th>
                  <th>Descrição</th>
                  <th className="num">Débito</th>
                  <th className="num">Crédito</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {edit.lines.map((l: Line, i: number) => (
                  <tr key={i}>
                    <td>
                      <input
                        list="fin-accounts"
                        style={{ width: 110, borderColor: l.account && !leaf(l.account) ? 'var(--red)' : undefined }}
                        value={l.account}
                        onChange={(e) => setLine(i, 'account', e.target.value.replace(/\D/g, ''))}
                      />
                      <div className="muted small">{chart?.find((a) => a.code === l.account)?.name ?? ''}</div>
                    </td>
                    <td>
                      <input value={l.description} onChange={(e) => setLine(i, 'description', e.target.value)} />
                    </td>
                    <td className="num">
                      <input className="num" style={{ width: 110 }} value={l.debit} onChange={(e) => setLine(i, 'debit', e.target.value)} />
                    </td>
                    <td className="num">
                      <input className="num" style={{ width: 110 }} value={l.credit} onChange={(e) => setLine(i, 'credit', e.target.value)} />
                    </td>
                    <td>
                      {edit.lines.length > 2 && (
                        <button className="btn small ghost" onClick={() => setEdit({ ...edit, lines: edit.lines.filter((_: Line, j: number) => j !== i) })}>
                          ✕
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={2}>
                    <button className="btn small" onClick={() => setEdit({ ...edit, lines: [...edit.lines, blank()] })}>
                      + Linha
                    </button>
                  </td>
                  <td className="num">
                    <strong>{eur(td)}</strong>
                  </td>
                  <td className="num">
                    <strong>{eur(tc)}</strong>
                  </td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
          {Math.abs(td - tc) > 0.005 && <div className="alert warn">Diferença entre débito e crédito: {eur(td - tc)}</div>}
          <datalist id="fin-accounts">
            {(chart ?? [])
              .filter((a) => leaf(a.code))
              .map((a) => (
                <option key={a.code} value={a.code}>
                  {a.name}
                </option>
              ))}
          </datalist>
        </Modal>
      )}
    </>
  );
}

// ───────────── Diários ─────────────

export function Journals() {
  const p = usePeriod(`${today().slice(0, 7)}-01`);
  const [journal, setJournal] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<any>(null);
  const { data } = useFin('/finance/accounting/journals', { from: p.from, to: p.to, journal, q });
  const { data: lines } = useFin<any[]>('/finance/accounting/entry-lines', { src: open?.src, id: open?.src_id }, !!open);
  return (
    <>
      <FinHead title="📒 Diários" sub="Todos os lançamentos do período, por diário. Toque num lançamento para ver as contas movimentadas." />
      {p.bar}
      {data && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          <button className={`btn small${!journal ? ' primary' : ''}`} onClick={() => setJournal('')}>
            Todos
          </button>
          {data.totals.map((t: any) => (
            <button key={t.journal} className={`btn small${journal === t.journal ? ' primary' : ''}`} onClick={() => setJournal(t.journal)}>
              {t.journal} · {t.name} ({t.docs})
            </button>
          ))}
          <input placeholder="Documento, descrição ou conta…" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 240 }} />
        </div>
      )}
      <div className="card">
        <DataTable
          rows={data?.entries}
          onRow={setOpen}
          columns={[
            { h: 'Data', r: (e: any) => dmy(e.dt) },
            { h: 'Diário', r: (e: any) => e.jr },
            { h: 'Documento', r: (e: any) => e.ref },
            { h: 'Origem', r: (e: any) => SRC[e.src] ?? e.src },
            { h: 'Descrição', r: (e: any) => e.descr },
            { h: 'Linhas', r: (e: any) => e.lines, num: true },
            { h: 'Valor', r: (e: any) => eur(e.debit), num: true },
          ]}
        />
        {data?.entries.length === 400 && <div className="muted small">A mostrar os 400 lançamentos mais recentes. Reduza o período para ver os restantes.</div>}
      </div>
      {open && (
        <Modal title={`${open.jr} · ${open.ref}`} onClose={() => setOpen(null)} wide>
          <div className="muted" style={{ marginBottom: 8 }}>
            {dmy(open.dt)} · {SRC[open.src] ?? open.src} · {open.descr}
          </div>
          <DataTable
            rows={lines}
            noExport
            columns={[
              { h: 'Conta', r: (l: any) => l.account },
              { h: 'Descrição', r: (l: any) => l.name },
              { h: 'Débito', r: (l: any) => (l.debit ? eur(l.debit) : ''), num: true },
              { h: 'Crédito', r: (l: any) => (l.credit ? eur(l.credit) : ''), num: true },
            ]}
          />
        </Modal>
      )}
    </>
  );
}

// ───────────── Balancete ─────────────

export function TrialBalance() {
  const p = usePeriod();
  const [level, setLevel] = useState(9);
  const [ledger, setLedger] = useState<any>(null);
  const { data } = useFin('/finance/accounting/trial-balance', { from: p.from, to: p.to });
  const rows = (data?.rows ?? []).filter((r: any) => r.level <= level || (level === 9 && r.leaf));
  return (
    <>
      <FinHead title="⚖️ Balancete" sub="Saldo inicial, movimentos do período e saldo final de cada conta. Toque numa conta para ver o extrato.">
        <select value={level} onChange={(e) => setLevel(Number(e.target.value))} aria-label="Nível">
          <option value={1}>Classes</option>
          <option value={2}>Contas de 2 dígitos</option>
          <option value={3}>Até 3 dígitos</option>
          <option value={9}>Todas as contas</option>
        </select>
      </FinHead>
      {p.bar}
      {data && Math.abs(data.totals.difference) > 0.01 && <div className="alert error">O balancete não está equilibrado: diferença {eur(data.totals.difference)}</div>}
      <div className="card">
        <DataTable
          rows={data ? rows : undefined}
          onRow={(r: any) => setLedger(r)}
          rowClass={(r: any) => (r.level <= 1 ? 'strong' : '')}
          exportTitle={`Balancete ${p.from} a ${p.to}`}
          columns={[
            { h: 'Conta', r: (r: any) => <span style={{ paddingLeft: (r.level - 1) * 12, fontWeight: r.level <= 2 ? 600 : undefined }}>{r.code}</span> },
            { h: 'Descrição', r: (r: any) => <span style={{ fontWeight: r.level <= 2 ? 600 : undefined }}>{r.name}</span> },
            { h: 'Saldo inicial', r: (r: any) => <Money v={r.opening} />, num: true },
            { h: 'Débito', r: (r: any) => eur(r.debit), num: true },
            { h: 'Crédito', r: (r: any) => eur(r.credit), num: true },
            { h: 'Saldo final', r: (r: any) => <Money v={r.closing} strong={r.level <= 2} />, num: true },
          ]}
          footer={
            data && (
              <tr>
                <td colSpan={3}>
                  <strong>Total dos movimentos (classes)</strong>
                </td>
                <td className="num">
                  <strong>{eur(data.totals.debit)}</strong>
                </td>
                <td className="num">
                  <strong>{eur(data.totals.credit)}</strong>
                </td>
                <td />
              </tr>
            )
          }
        />
      </div>
      {ledger && <AccountLedger account={ledger.code} name={ledger.name} from={p.from} to={p.to} onClose={() => setLedger(null)} />}
    </>
  );
}

// ───────────── Balanço ─────────────

const BS_ASSETS: Array<[string, string]> = [
  ['tangible', 'Ativos fixos tangíveis'],
  ['intangible', 'Ativos intangíveis'],
  ['inventories', 'Inventários'],
  ['customers', 'Clientes'],
  ['state', 'Estado e outros entes públicos'],
  ['other', 'Outros ativos correntes'],
  ['cash', 'Caixa e depósitos bancários'],
];
const BS_EQUITY: Array<[string, string]> = [
  ['capital', 'Capital subscrito'],
  ['reserves', 'Reservas'],
  ['retained', 'Resultados transitados'],
  ['result', 'Resultado líquido do período (antes de imposto)'],
];
const BS_LIAB: Array<[string, string]> = [
  ['loansLong', 'Financiamentos obtidos (não corrente)'],
  ['suppliers', 'Fornecedores'],
  ['customerAdvances', 'Adiantamentos de clientes'],
  ['state', 'Estado e outros entes públicos'],
  ['loansShort', 'Financiamentos obtidos (corrente)'],
  ['other', 'Outros passivos correntes'],
];

export function BalanceSheet() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const [at, setAt] = useState(today());
  const { data } = useFin('/finance/accounting/balance-sheet', { at });
  const { data: inv } = useFin('/finance/inventory-check');
  const row = (label: string, a: number, b: number, strong?: boolean) => (
    <tr key={label} className={strong ? 'strong' : ''}>
      <td style={{ fontWeight: strong ? 600 : undefined, paddingLeft: strong ? undefined : 20 }}>{label}</td>
      <td className="num">
        <Money v={a} strong={strong} />
      </td>
      <td className="num">
        <Money v={b} />
      </td>
    </tr>
  );
  return (
    <>
      <FinHead title="🏛️ Balanço" sub="Ativo, capital próprio e passivo a uma data, comparado com a mesma data do ano anterior">
        <input type="date" value={at} onChange={(e) => setAt(e.target.value)} />
      </FinHead>
      {inv && Math.abs(inv.difference) >= 1 && (
        <Note>
          O inventário na contabilidade ({eur(inv.ledger)}) é diferente da valorização do stock ao custo médio ({eur(inv.stock)}): diferença de {eur(inv.difference)}. Acontece
          quando há stock que não entrou por faturas de compra (ex.: saldos iniciais).{' '}
          {can('MANAGER') && (
            <button
              className="btn small primary"
              disabled={busy}
              onClick={() =>
                confirm('Criar um lançamento de abertura (32 vs. 56) para acertar o inventário?') &&
                run(async () => {
                  await post('/finance/inventory-adjust', {});
                  qc.invalidateQueries({ queryKey: ['fin'] });
                }, 'Inventário acertado')
              }
            >
              Acertar inventário
            </button>
          )}
        </Note>
      )}
      {!data ? (
        <Loading />
      ) : (
        <>
          {Math.abs(data.cur.difference) > 0.01 && <div className="alert error">Diferença no balanço: {eur(data.cur.difference)}</div>}
          <div className="grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 16 }}>
            <section className="card">
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Ativo</th>
                      <th className="num">{dmy(data.at)}</th>
                      <th className="num">{dmy(data.prevAt)}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {row('Ativo não corrente', data.cur.nonCurrentAssets, data.prev.nonCurrentAssets, true)}
                    {BS_ASSETS.slice(0, 2).map(([k, l]) => row(l, data.cur.assets[k], data.prev.assets[k]))}
                    {row('Ativo corrente', data.cur.currentAssets, data.prev.currentAssets, true)}
                    {BS_ASSETS.slice(2).map(([k, l]) => row(l, data.cur.assets[k], data.prev.assets[k]))}
                    {row('Total do ativo', data.cur.totalAssets, data.prev.totalAssets, true)}
                  </tbody>
                </table>
              </div>
            </section>
            <section className="card">
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Capital próprio e passivo</th>
                      <th className="num">{dmy(data.at)}</th>
                      <th className="num">{dmy(data.prevAt)}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {row('Capital próprio', data.cur.totalEquity, data.prev.totalEquity, true)}
                    {BS_EQUITY.map(([k, l]) => row(l, data.cur.equity[k], data.prev.equity[k]))}
                    {row('Passivo não corrente', data.cur.nonCurrentLiab, data.prev.nonCurrentLiab, true)}
                    {row(BS_LIAB[0][1], data.cur.liab.loansLong, data.prev.liab.loansLong)}
                    {row('Passivo corrente', data.cur.currentLiab, data.prev.currentLiab, true)}
                    {BS_LIAB.slice(1).map(([k, l]) => row(l, data.cur.liab[k], data.prev.liab[k]))}
                    {row('Total do capital próprio e do passivo', data.cur.totalEquity + data.cur.totalLiab, data.prev.totalEquity + data.prev.totalLiab, true)}
                  </tbody>
                </table>
              </div>
              <div className="muted small">Imposto estimado do ano (ainda não apurado): {eur(data.cur.estimatedTax)}</div>
            </section>
          </div>
        </>
      )}
    </>
  );
}

// ───────────── Demonstração de resultados ─────────────

export function IncomeStatement() {
  const p = usePeriod();
  const [monthly, setMonthly] = useState(false);
  const { data } = useFin('/finance/accounting/income-statement', { from: p.from, to: p.to, monthly: monthly ? 1 : undefined });
  return (
    <>
      <FinHead title="📈 Demonstração de resultados" sub="Por naturezas (SNC), com o período homólogo do ano anterior">
        <label className="check">
          <input type="checkbox" checked={monthly} onChange={(e) => setMonthly(e.target.checked)} /> Mês a mês
        </label>
      </FinHead>
      {p.bar}
      {!data ? (
        <Loading />
      ) : (
        <section className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Rubrica</th>
                  {monthly && data.months.map((m: any) => <th key={m.month} className="num">{`${MONTHS[Number(m.month.slice(5)) - 1]} ${m.month.slice(2, 4)}`}</th>)}
                  <th className="num">
                    {dmy(data.from)} a {dmy(data.to)}
                  </th>
                  {!monthly && (
                    <>
                      <th className="num">Homólogo {data.prevFrom.slice(0, 4)}</th>
                      <th className="num">Variação</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {data.lines.map(([k, label, kind]: [string, string, string]) => (
                  <Fragment key={k}>
                    <tr className={kind === 'total' ? 'strong' : ''}>
                      <td style={{ fontWeight: kind === 'total' ? 600 : undefined }}>{label}</td>
                      {monthly &&
                        data.months.map((m: any) => (
                          <td key={m.month} className="num">
                            {<Money v={m.is[k]} />}
                          </td>
                        ))}
                      <td className="num">
                        <Money v={data.cur[k]} strong={kind === 'total'} />
                      </td>
                      {!monthly && (
                        <>
                          <td className="num">
                            <Money v={data.prev[k]} />
                          </td>
                          <td className="num">
                            <Change cur={data.cur[k]} prev={data.prev[k]} invert={['cogs', 'fse', 'staff', 'otherExp', 'dep', 'finExp', 'tax'].includes(k)} />
                          </td>
                        </>
                      )}
                    </tr>
                    {(k === 'gross' || k === 'ebitda' || k === 'ebit' || k === 'result') && (
                      <tr className="muted">
                        <td style={{ paddingLeft: 20 }}>em % das vendas</td>
                        {monthly &&
                          data.months.map((m: any) => (
                            <td key={m.month} className="num">
                              {pctTxt(m.is.sales ? (m.is[k] / m.is.sales) * 100 : null)}
                            </td>
                          ))}
                        <td className="num">{pctTxt(data.cur.sales ? (data.cur[k] / data.cur.sales) * 100 : null)}</td>
                        {!monthly && (
                          <>
                            <td className="num">{pctTxt(data.prev.sales ? (data.prev[k] / data.prev.sales) * 100 : null)}</td>
                            <td />
                          </>
                        )}
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <div className="muted small">
            IRC estimado: {eur(data.cur.taxDetail.irc)} + derrama {eur(data.cur.taxDetail.derrama)}. Valores provisórios até ao apuramento pelo contabilista.
          </div>
        </section>
      )}
    </>
  );
}
