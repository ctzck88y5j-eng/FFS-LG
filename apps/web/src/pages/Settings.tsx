import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, post, put } from '../lib/api';
import { useAuth } from '../lib/auth';
import { DOC_NAMES, n2 } from '../lib/format';
import { Badge, DataTable, Field, Modal, PageHead, Tabs, useAction, useForm } from '../components/ui';

type Tab = 'empresa' | 'series' | 'iva' | 'vendedores' | 'marcas' | 'armazens' | 'utilizadores' | 'importar' | 'auditoria';

export function Settings() {
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>('empresa');
  return (
    <>
      <PageHead title="Configuração" />
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          ['empresa', 'Empresa'],
          ['series', 'Séries e ATCUD'],
          ['iva', 'Taxas de IVA'],
          ['vendedores', 'Vendedores'],
          ['marcas', 'Marcas / parceiros'],
          ['armazens', 'Armazéns'],
          ['utilizadores', 'Utilizadores'],
          ['importar', 'Importar dados'],
          ['auditoria', 'Registo de atividade'],
        ]}
      />
      {!can('MANAGER') && <div className="alert">Só pode consultar. Alterações exigem perfil de gestor ou administrador.</div>}
      {tab === 'empresa' && <CompanyTab />}
      {tab === 'series' && <SeriesTab />}
      {tab === 'iva' && <TaxesTab />}
      {tab === 'vendedores' && (
        <SimpleCrud
          endpoint="/salespeople"
          title="vendedor"
          fields={[
            ['code', 'Código'],
            ['name', 'Nome'],
            ['email', 'Email'],
            ['phone', 'Telefone'],
            ['commissionPct', 'Comissão %'],
          ]}
          blank={{ code: '', name: '', email: '', phone: '', commissionPct: '0', active: true }}
        />
      )}
      {tab === 'marcas' && (
        <SimpleCrud
          endpoint="/brands"
          title="marca"
          hint="O prefixo do código de artigo associa automaticamente os artigos importados à marca (ex.: U81)."
          fields={[
            ['code', 'Código'],
            ['name', 'Nome'],
            ['productCodePrefix', 'Prefixo do código de artigo'],
          ]}
          blank={{ code: '', name: '', productCodePrefix: '', active: true }}
        />
      )}
      {tab === 'armazens' && (
        <SimpleCrud
          endpoint="/inventory/warehouses"
          title="armazém"
          fields={[
            ['code', 'Código'],
            ['name', 'Nome'],
            ['address', 'Morada'],
          ]}
          flags={[['isDefault', 'Armazém por omissão']]}
          blank={{ code: '', name: '', address: '', isDefault: false, active: true }}
        />
      )}
      {tab === 'utilizadores' && <UsersTab />}
      {tab === 'importar' && <ImportTab />}
      {tab === 'auditoria' && <AuditTab />}
    </>
  );
}

function CompanyTab() {
  const qc = useQueryClient();
  const { can, reload } = useAuth();
  const { run, busy } = useAction();
  const { data } = useQuery({ queryKey: ['company'], queryFn: () => get('/company') });
  if (!data) return null;
  return <CompanyForm key={data.updatedAt} data={data} readOnly={!can('ADMIN')} busy={busy} onSave={(v) => run(async () => { await put('/company', v); qc.invalidateQueries({ queryKey: ['company'] }); await reload(); }, 'Dados da empresa guardados')} />;
}

function CompanyForm({ data, onSave, busy, readOnly }: { data: any; onSave: (v: any) => void; busy: boolean; readOnly: boolean }) {
  const f = useForm({ ...data });
  const fields: Array<[string, string]> = [
    ['name', 'Nome / firma'],
    ['taxId', 'NIF'],
    ['address', 'Morada'],
    ['postalCode', 'Código postal'],
    ['city', 'Localidade'],
    ['email', 'Email'],
    ['phone', 'Telefone'],
    ['website', 'Website'],
    ['iban', 'IBAN (impresso nas faturas)'],
    ['shareCapital', 'Capital social'],
    ['commercialRegistry', 'Conservatória / matrícula'],
  ];
  return (
    <div className="card">
      <div className="form-grid">
        {fields.map(([k, l]) => (
          <Field key={k} label={l}>
            <input disabled={readOnly} {...f.bind(k)} />
          </Field>
        ))}
        <Field label="Espaço fiscal">
          <select disabled={readOnly} {...f.bind('fiscalRegion')}>
            <option value="PT">Continente</option>
            <option value="PT-AC">Açores</option>
            <option value="PT-MA">Madeira</option>
          </select>
        </Field>
      </div>
      <label className="field check mt">
        <input type="checkbox" disabled={readOnly} {...f.check('allowNegativeStock')} /> Permitir vender sem stock (stock negativo)
      </label>
      {!readOnly && (
        <button
          className="btn primary mt"
          disabled={busy}
          onClick={() => {
            const { id: _i, createdAt: _c, updatedAt: _u, currency: _cu, country: _co, ...rest } = f.values;
            onSave(rest);
          }}
        >
          Guardar
        </button>
      )}
    </div>
  );
}

function SeriesTab() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { data } = useQuery({ queryKey: ['series'], queryFn: () => get('/series') });
  const [edit, setEdit] = useState<any>(null);
  return (
    <>
      <div className="alert info" style={{ marginBottom: 12 }}>
        Cada série tem de ser comunicada à AT antes de ser usada (Portal das Finanças → Faturas e Recibos → Séries). O código de validação devolvido pela AT forma o ATCUD impresso em cada documento
        (código-número). Depois do primeiro documento, a série não pode ser alterada.
      </div>
      <div className="card flush">
        <div className="row" style={{ padding: 12 }}>
          {can('ADMIN') && (
            <button className="btn primary" onClick={() => setEdit({ documentType: 'FT', code: `${new Date().getFullYear()}B`, description: '', validationCode: '', isDefault: false, active: true })}>
              + Nova série
            </button>
          )}
        </div>
        <DataTable
          rows={data}
          onRow={can('ADMIN') ? (s: any) => setEdit({ ...s, validationCode: s.validationCode ?? '' }) : undefined}
          columns={[
            { h: 'Tipo', r: (s: any) => `${s.documentType} · ${DOC_NAMES[s.documentType]}` },
            { h: 'Série', r: (s: any) => <strong>{s.code}</strong> },
            { h: 'Código AT (ATCUD)', r: (s: any) => s.validationCode ?? <Badge color="orange" label="Por comunicar" /> },
            { h: 'Próximo n.º', num: true, r: (s: any) => s.nextNumber },
            { h: 'Último doc.', r: (s: any) => s.lastDate ?? '' },
            { h: '', r: (s: any) => <>{s.isDefault && <Badge color="blue" label="Por omissão" />} {!s.active && <Badge label="Inativa" />}</> },
          ]}
        />
      </div>
      {edit && (
        <Modal
          title={edit.id ? `Série ${edit.documentType} ${edit.code}` : 'Nova série'}
          onClose={() => setEdit(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const body = { documentType: edit.documentType, code: edit.code, description: edit.description, validationCode: edit.validationCode || null, isDefault: edit.isDefault, active: edit.active };
                  if (edit.id) await put(`/series/${edit.id}`, body);
                  else await post('/series', body);
                  qc.invalidateQueries({ queryKey: ['series'] });
                  setEdit(null);
                }, 'Série guardada')
              }
            >
              Guardar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Tipo de documento">
              <select disabled={edit.nextNumber > 1} value={edit.documentType} onChange={(e) => setEdit({ ...edit, documentType: e.target.value })}>
                {Object.entries(DOC_NAMES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {k} · {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Identificador da série">
              <input disabled={edit.nextNumber > 1} value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} />
            </Field>
            <Field label="Código de validação AT">
              <input disabled={edit.nextNumber > 1} value={edit.validationCode} onChange={(e) => setEdit({ ...edit, validationCode: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Descrição">
              <input value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
            </Field>
          </div>
          <div className="row mt">
            <label className="field check">
              <input type="checkbox" checked={edit.isDefault} onChange={(e) => setEdit({ ...edit, isDefault: e.target.checked })} /> Série por omissão
            </label>
            <label className="field check">
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Ativa
            </label>
          </div>
        </Modal>
      )}
    </>
  );
}

function TaxesTab() {
  const { data } = useQuery({ queryKey: ['taxes'], queryFn: () => get('/taxes') });
  const { data: ex } = useQuery({ queryKey: ['exemptions'], queryFn: () => get('/taxes/exemptions') });
  return (
    <div className="grid grid-2">
      <div className="card flush">
        <h2>Taxas de IVA</h2>
        <DataTable
          rows={data}
          columns={[
            { h: 'Espaço fiscal', r: (t: any) => t.region },
            { h: 'Código', r: (t: any) => t.code },
            { h: 'Descrição', r: (t: any) => t.description },
            { h: 'Taxa', num: true, r: (t: any) => `${n2(t.percentage)}%` },
          ]}
        />
      </div>
      <div className="card flush">
        <h2>Motivos de isenção (AT)</h2>
        <DataTable
          rows={ex}
          columns={[
            { h: 'Código', r: (t: any) => t.code },
            { h: 'Motivo', r: (t: any) => t.description },
            { h: 'Norma', r: (t: any) => t.legalReference },
          ]}
        />
      </div>
    </div>
  );
}

function SimpleCrud({ endpoint, title, fields, flags = [], blank, hint }: { endpoint: string; title: string; fields: Array<[string, string]>; flags?: Array<[string, string]>; blank: Record<string, any>; hint?: ReactNode }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { data } = useQuery({ queryKey: [endpoint], queryFn: () => get(endpoint) });
  const [edit, setEdit] = useState<any>(null);
  return (
    <>
      {hint && <div className="alert info" style={{ marginBottom: 12 }}>{hint}</div>}
      <div className="card flush">
        <div className="row" style={{ padding: 12 }}>
          {can('MANAGER') && (
            <button className="btn primary" onClick={() => setEdit({ ...blank })}>
              + Novo {title}
            </button>
          )}
        </div>
        <DataTable
          rows={data}
          onRow={can('MANAGER') ? setEdit : undefined}
          columns={[
            ...fields.map(([k, l]) => ({ h: l, r: (r: any) => r[k] })),
            ...flags.map(([k, l]) => ({ h: l, r: (r: any) => (r[k] ? '✓' : '') })),
            { h: 'Estado', r: (r: any) => (r.active ? <Badge color="green" label="Ativo" /> : <Badge label="Inativo" />) },
          ]}
        />
      </div>
      {edit && (
        <Modal
          title={edit.id ? `Editar ${title}` : `Novo ${title}`}
          onClose={() => setEdit(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const body = Object.fromEntries([...fields.map(([k]) => k), ...flags.map(([k]) => k), 'active'].map((k) => [k, edit[k]]));
                  if (edit.id) await put(`${endpoint}/${edit.id}`, body);
                  else await post(endpoint, body);
                  qc.invalidateQueries({ queryKey: [endpoint] });
                  setEdit(null);
                }, 'Guardado')
              }
            >
              Guardar
            </button>
          }
        >
          <div className="form-grid">
            {fields.map(([k, l]) => (
              <Field key={k} label={l}>
                <input value={edit[k] ?? ''} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} />
              </Field>
            ))}
          </div>
          <div className="row mt">
            {[...flags, ['active', 'Ativo'] as [string, string]].map(([k, l]) => (
              <label key={k} className="field check">
                <input type="checkbox" checked={!!edit[k]} onChange={(e) => setEdit({ ...edit, [k]: e.target.checked })} /> {l}
              </label>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}

const ROLES: Record<string, string> = { ADMIN: 'Administrador', MANAGER: 'Gestor', USER: 'Utilizador' };

function UsersTab() {
  const qc = useQueryClient();
  const { can, user } = useAuth();
  const { run, busy } = useAction();
  const { data } = useQuery({ queryKey: ['members'], queryFn: () => get('/company/members') });
  const { data: salespeople = [] } = useQuery({ queryKey: ['salespeople'], queryFn: () => get('/salespeople') });
  const [edit, setEdit] = useState<any>(null);
  return (
    <>
      <p className="muted">Administrador: tudo, incluindo séries e utilizadores. Gestor: artigos, stocks, anulações e SAF-T. Utilizador: emitir documentos, clientes e CRM.</p>
      <div className="card flush">
        <div className="row" style={{ padding: 12 }}>
          {can('ADMIN') && (
            <button className="btn primary" onClick={() => setEdit({ email: '', name: '', password: '', role: 'USER', salespersonId: '' })}>
              + Adicionar utilizador
            </button>
          )}
        </div>
        <DataTable
          rows={data}
          onRow={can('ADMIN') ? (m: any) => setEdit({ ...m, salespersonId: m.salespersonId ?? '' }) : undefined}
          columns={[
            { h: 'Nome', r: (m: any) => m.name },
            { h: 'Email', r: (m: any) => m.email },
            { h: 'Perfil', r: (m: any) => <Badge color="blue" label={ROLES[m.role]} /> },
            { h: 'Vendedor', r: (m: any) => salespeople.find((s: any) => s.id === m.salespersonId)?.name ?? '' },
          ]}
        />
      </div>
      {edit && (
        <Modal
          title={edit.userId ? edit.name : 'Adicionar utilizador'}
          onClose={() => setEdit(null)}
          footer={
            <>
              {edit.userId && edit.userId !== user?.id && (
                <button
                  className="btn danger"
                  onClick={() =>
                    confirm('Retirar o acesso a esta empresa?') &&
                    run(async () => {
                      await del(`/company/members/${edit.userId}`);
                      qc.invalidateQueries({ queryKey: ['members'] });
                      setEdit(null);
                    })
                  }
                >
                  Retirar acesso
                </button>
              )}
              <button
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    if (edit.userId) await put(`/company/members/${edit.userId}`, { role: edit.role, salespersonId: edit.salespersonId || null });
                    else await post('/company/members', { email: edit.email, name: edit.name || undefined, password: edit.password || undefined, role: edit.role, salespersonId: edit.salespersonId || null });
                    qc.invalidateQueries({ queryKey: ['members'] });
                    setEdit(null);
                  }, 'Utilizador guardado')
                }
              >
                Guardar
              </button>
            </>
          }
        >
          <div className="form-grid">
            {!edit.userId && (
              <>
                <Field label="Email">
                  <input type="email" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} />
                </Field>
                <Field label="Nome (utilizador novo)">
                  <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
                </Field>
                <Field label="Palavra-passe (utilizador novo, mín. 8)">
                  <input type="password" autoComplete="new-password" value={edit.password} onChange={(e) => setEdit({ ...edit, password: e.target.value })} />
                </Field>
              </>
            )}
            <Field label="Perfil">
              <select value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value })}>
                {Object.entries(ROLES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="É o vendedor">
              <select value={edit.salespersonId} onChange={(e) => setEdit({ ...edit, salespersonId: e.target.value })}>
                <option value="">—</option>
                {salespeople.map((s: any) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}

function ImportTab() {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [result, setResult] = useState<any>(null);
  const [setStock, setSetStock] = useState(true);
  const upload = (kind: 'customers' | 'products') => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    run(async () => {
      const buf = await file.arrayBuffer();
      // Programas de faturação portugueses exportam muitas vezes em Windows-1252
      let csv = new TextDecoder('utf-8').decode(buf);
      if (csv.includes('�')) csv = new TextDecoder('windows-1252').decode(buf);
      const r = await post(`/import/${kind}`, { csv, setStock });
      setResult({ kind, ...r });
      qc.invalidateQueries();
      return r;
    }, 'Importação concluída');
  };
  return (
    <div className="grid grid-2">
      <div className="card">
        <h2>Clientes</h2>
        <p className="muted small">
          CSV (separado por ; , ou tab) com cabeçalho. Colunas reconhecidas: <code>codigo, nome, nif/contribuinte, morada, cp/codigo postal, localidade, pais, email, telefone</code>. Clientes
          existentes (pelo NIF ou código) são atualizados; o nome não é alterado.
        </p>
        <input type="file" accept=".csv,.txt" disabled={busy} onChange={upload('customers')} />
      </div>
      <div className="card">
        <h2>Artigos e stock</h2>
        <p className="muted small">
          Colunas reconhecidas: <code>codigo/cod, descricao/artigo, unidade, preco/pvp, iva, custo, stock/quantidade, familia, ean</code>. A marca é atribuída pelo prefixo do código.
        </p>
        <label className="field check">
          <input type="checkbox" checked={setStock} onChange={(e) => setSetStock(e.target.checked)} /> Acertar o stock do armazém principal para a quantidade do ficheiro
        </label>
        <input type="file" accept=".csv,.txt" disabled={busy} onChange={upload('products')} className="mt" />
      </div>
      {result && (
        <div className="card">
          <h3>Resultado</h3>
          <p>
            {result.rows} linhas · {result.created} criados · {result.updated} atualizados{result.stockSet != null && ` · ${result.stockSet} acertos de stock`}
          </p>
          {result.errors.length > 0 && (
            <div className="alert error">
              {result.errors.slice(0, 30).map((e: string) => (
                <div key={e}>{e}</div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function AuditTab() {
  const { can } = useAuth();
  const { data } = useQuery({ queryKey: ['audit'], queryFn: () => get('/company/audit'), enabled: can('MANAGER') });
  return (
    <div className="card flush">
      <DataTable
        rows={can('MANAGER') ? data : []}
        columns={[
          { h: 'Data', r: (a: any) => new Date(a.createdAt).toLocaleString('pt-PT') },
          { h: 'Ação', r: (a: any) => a.action },
          { h: 'Entidade', r: (a: any) => a.entity },
          { h: 'Detalhe', r: (a: any) => <span className="small muted">{a.data ? JSON.stringify(a.data).slice(0, 120) : ''}</span> },
        ]}
      />
    </div>
  );
}
