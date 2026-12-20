import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, openFile, post, put } from '../lib/api';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { DOC_NAMES, n2 } from '../lib/format';
import { Badge, DataTable, Field, Modal, PageHead, Tabs, useAction, useForm } from '../components/ui';
import { FamiliesTab } from '../components/families';
import { currentTheme, setTheme, THEMES, type ThemeId } from '../lib/theme';

type Tab =
  | 'testes'
  | 'empresa'
  | 'series'
  | 'iva'
  | 'vendedores'
  | 'marcas'
  | 'armazens'
  | 'utilizadores'
  | 'importar'
  | 'auditoria'
  | 'aparencia'
  | 'familias'
  | 'parceiros'
  | 'viaturas'
  | 'at';

export function Settings() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'empresa';
  const setTab = (t: Tab) => setParams({ tab: t }, { replace: true });
  return (
    <>
      <PageHead title="Configuração" />
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          ['empresa', 'Empresa'],
          ['aparencia', 'Aparência'],
          ['series', 'Séries e ATCUD'],
          ['iva', 'Taxas de IVA'],
          ['vendedores', 'Vendedores'],
          ['familias', 'Famílias'],
          ['marcas', 'Marcas'],
          ['parceiros', 'Parceiros'],
          ['armazens', 'Armazéns'],
          ['viaturas', 'Viaturas'],
          ['at', 'Comunicação AT'],
          ['utilizadores', 'Utilizadores'],
          ['importar', 'Importar / exportar'],
          ['auditoria', 'Registo de atividade'],
          ['testes', 'Empresa de testes'],
        ]}
      />
      {!can('MANAGER') && <div className="alert">Só pode consultar. Alterações exigem perfil de gestor ou administrador.</div>}
      {tab === 'empresa' && <CompanyTab />}
      {tab === 'aparencia' && <AppearanceTab />}
      {tab === 'testes' && <SandboxTab />}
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
          hint="Marcas dos artigos. O prefixo do código de artigo associa automaticamente os artigos importados à marca."
          fields={[
            ['code', 'Código'],
            ['name', 'Nome'],
            ['productCodePrefix', 'Prefixo do código de artigo'],
          ]}
          blank={{ code: '', name: '', productCodePrefix: '', active: true }}
        />
      )}
      {tab === 'parceiros' && (
        <SimpleCrud
          endpoint="/partners"
          title="parceiro"
          hint="Parceiros (ex.: casas representadas ou fornecedores principais), em separado das marcas. O prefixo do código de artigo associa automaticamente os artigos importados ao parceiro (ex.: U81)."
          fields={[
            ['code', 'Código'],
            ['name', 'Nome'],
            ['taxId', 'NIF'],
            ['productCodePrefix', 'Prefixo do código de artigo'],
          ]}
          blank={{ code: '', name: '', taxId: '', productCodePrefix: '', active: true }}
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
      {tab === 'viaturas' && (
        <SimpleCrud
          endpoint="/vehicles"
          title="viatura"
          hint="Frota para as entregas. Tara = peso da viatura em vazio; peso bruto = máximo legal (livrete). A carga útil disponível é peso bruto − tara (ou a indicada). No fim do picking atribui-se a viatura e o programa avisa se a carga exceder a carga útil."
          fields={[
            ['plate', 'Matrícula'],
            ['description', 'Descrição'],
            ['tareKg', 'Tara (kg)'],
            ['grossKg', 'Peso bruto (kg)'],
            ['payloadKg', 'Carga útil (kg, 0 = bruto − tara)'],
            ['driver', 'Motorista habitual'],
          ]}
          blank={{ plate: '', description: '', tareKg: '0', grossKg: '0', payloadKg: '0', driver: '', active: true }}
        />
      )}
      {tab === 'at' && <AtTab />}
      {tab === 'familias' && <FamiliesTab />}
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
  return (
    <CompanyForm
      key={data.updatedAt}
      data={data}
      readOnly={!can('ADMIN')}
      busy={busy}
      onSave={(v) =>
        run(async () => {
          await put('/company', v);
          qc.invalidateQueries({ queryKey: ['company'] });
          await reload();
        }, 'Dados da empresa guardados')
      }
    />
  );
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
        Cada série tem de ser comunicada à AT antes de ser usada (Portal das Finanças → Faturas e Recibos → Séries). O código de validação devolvido pela AT forma o ATCUD impresso
        em cada documento (código-número). Depois do primeiro documento, a série não pode ser alterada.
      </div>
      <div className="card flush">
        <div className="row" style={{ padding: 12 }}>
          {can('ADMIN') && (
            <button
              className="btn primary"
              onClick={() => setEdit({ documentType: 'FT', code: `${new Date().getFullYear()}B`, description: '', validationCode: '', isDefault: false, active: true })}
            >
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
            {
              h: '',
              r: (s: any) => (
                <>
                  {s.isDefault && <Badge color="blue" label="Por omissão" />} {!s.active && <Badge label="Inativa" />}
                </>
              ),
            },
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
                  const body = {
                    documentType: edit.documentType,
                    code: edit.code,
                    description: edit.description,
                    validationCode: edit.validationCode || null,
                    isDefault: edit.isDefault,
                    active: edit.active,
                  };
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

function SimpleCrud({
  endpoint,
  title,
  fields,
  flags = [],
  blank,
  hint,
}: {
  endpoint: string;
  title: string;
  fields: Array<[string, string]>;
  flags?: Array<[string, string]>;
  blank: Record<string, any>;
  hint?: ReactNode;
}) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { data } = useQuery({ queryKey: [endpoint], queryFn: () => get(endpoint) });
  const [edit, setEdit] = useState<any>(null);
  return (
    <>
      {hint && (
        <div className="alert info" style={{ marginBottom: 12 }}>
          {hint}
        </div>
      )}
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
                    else
                      await post('/company/members', {
                        email: edit.email,
                        name: edit.name || undefined,
                        password: edit.password || undefined,
                        role: edit.role,
                        salespersonId: edit.salespersonId || null,
                      });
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
  const { can } = useAuth();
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
  const download = (kind: 'customers' | 'products', name: string) => run(() => openFile(`/export/${kind}.csv`, name));
  const today = new Date().toISOString().slice(0, 10);
  const Actions = ({ kind, name }: { kind: 'customers' | 'products'; name: string }) => (
    <div className="row mt" style={{ flexWrap: 'wrap' }}>
      <button className="btn" disabled={busy} onClick={() => download(kind, `${name}_${today}.csv`)}>
        ⬇ Exportar (descarregar ficheiro)
      </button>
      {can('MANAGER') && (
        <label className={`btn primary file-btn${busy ? ' disabled' : ''}`}>
          ⬆ Importar (enviar ficheiro)
          <input type="file" accept=".csv,.txt,text/csv,text/plain" disabled={busy} onChange={upload(kind)} />
        </label>
      )}
    </div>
  );
  return (
    <div className="grid grid-2">
      <div className="card" style={{ gridColumn: '1 / -1' }}>
        <p className="muted small" style={{ margin: 0 }}>
          <strong>Exportar</strong> descarrega um ficheiro CSV (abre no Excel ou no Numbers) com as mesmas colunas que a importação aceita: pode descarregar, corrigir e voltar a
          enviar. <strong>Importar</strong> envia um ficheiro CSV separado por <code>;</code>, <code>,</code> ou tabulação, com cabeçalho. No Excel ou Numbers use «Exportar /
          Guardar como → CSV».
        </p>
      </div>
      <div className="card">
        <h2>Clientes</h2>
        <p className="muted small">
          Colunas: <code>codigo, nome, nif, morada, codigo postal, localidade, pais, email, telefone, prazo, desconto, tipo, ativo</code>. Os clientes que já existem (pelo NIF ou
          pelo código) são atualizados; o nome não é alterado.
        </p>
        <Actions kind="customers" name="clientes" />
      </div>
      <div className="card">
        <h2>Artigos e stock</h2>
        <p className="muted small">
          Colunas: <code>codigo, descricao, tipo, unidade, preco, iva, custo, stock, familia, marca, parceiro, corredor, rack, nivel, ean, ativo</code>. A família pode vir com o
          caminho completo (ex.: <code>Bebidas &gt; Vinhos &gt; Tintos</code>); sem marca ou parceiro, são atribuídos pelo prefixo do código.
        </p>
        <label className="field check">
          <input type="checkbox" checked={setStock} onChange={(e) => setSetStock(e.target.checked)} /> Ao importar, acertar o stock do armazém principal para a quantidade do
          ficheiro
        </label>
        <Actions kind="products" name="artigos" />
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

/** Empresa de testes: cópia da empresa real para experimentar correções sem riscos. */
function SandboxTab() {
  const { company, companies, can, reload, selectCompany } = useAuth();
  const { run, busy } = useAction();
  const { data, refetch } = useQuery({ queryKey: ['sandbox'], queryFn: () => get('/sandbox') });
  const [confirm, setConfirm] = useState(false);
  if (!data) return null;
  const inSandbox = data.isSandbox;
  const create = () =>
    run(async () => {
      const r = await post('/sandbox');
      await reload();
      setConfirm(false);
      await refetch();
      selectCompany(r.id);
      return r;
    }, 'Empresa de testes pronta');
  const remove = () =>
    run(async () => {
      const r = await del('/sandbox');
      if (inSandbox) selectCompany(r.realCompanyId);
      await reload();
      await refetch();
    }, 'Empresa de testes apagada');
  return (
    <div className="card" style={{ display: 'grid', gap: 14, maxWidth: 820 }}>
      <h2 style={{ margin: 0 }}>Empresa de testes</h2>
      <p style={{ margin: 0 }}>
        Uma cópia completa da empresa — clientes, artigos, documentos, stock, tesouraria e salários — para experimentar correções, treinar colaboradores ou testar um procedimento
        antes de o fazer na empresa real.
      </p>
      <ul style={{ margin: 0 }}>
        <li>
          Os documentos emitidos na cópia levam a indicação <strong>"Documento emitido para fins de formação — sem valor fiscal"</strong> e não têm código QR.
        </li>
        <li>A cópia não exporta SAF-T e nada do que se faz nela passa para a empresa real.</li>
        <li>Pode recriá-la quando quiser: a cópia anterior é apagada e substituída pelos dados atuais da empresa real.</li>
      </ul>
      {inSandbox ? (
        <div className="alert info">
          Está na empresa de testes ({company?.name}).{' '}
          {data.realCompanyId && companies.some((c) => c.id === data.realCompanyId) && (
            <button className="btn small" onClick={() => selectCompany(data.realCompanyId)}>
              Voltar à empresa real
            </button>
          )}
        </div>
      ) : data.sandbox ? (
        <div className="alert info">
          Cópia criada a {new Date(data.sandbox.createdAt).toLocaleString('pt-PT')}: <strong>{data.sandbox.name}</strong>.
        </div>
      ) : (
        <div className="alert info">Ainda não existe empresa de testes.</div>
      )}
      {can('ADMIN') ? (
        <div className="row">
          {!inSandbox && data.sandbox && companies.some((c) => c.id === data.sandbox.id) && (
            <button className="btn primary" onClick={() => selectCompany(data.sandbox.id)}>
              Entrar na empresa de testes
            </button>
          )}
          {!inSandbox && (
            <button className={`btn ${data.sandbox ? '' : 'primary'}`} disabled={busy} onClick={() => (data.sandbox ? setConfirm(true) : create())}>
              {data.sandbox ? 'Recriar com os dados atuais' : 'Criar empresa de testes'}
            </button>
          )}
          {(data.sandbox || inSandbox) && (
            <button className="btn danger" disabled={busy} onClick={remove}>
              Apagar empresa de testes
            </button>
          )}
        </div>
      ) : (
        <p className="muted">Só um administrador pode criar ou apagar a empresa de testes.</p>
      )}
      {confirm && (
        <Modal
          title="Recriar a empresa de testes?"
          onClose={() => setConfirm(false)}
          footer={
            <>
              <button className="btn" onClick={() => setConfirm(false)}>
                Cancelar
              </button>
              <button className="btn primary" disabled={busy} onClick={create}>
                Recriar
              </button>
            </>
          }
        >
          Tudo o que foi feito na cópia atual é apagado e substituído por uma cópia nova da empresa real.
        </Modal>
      )}
    </div>
  );
}

/** Cor da interface, guardada neste dispositivo */
function AppearanceTab() {
  const [cur, setCur] = useState<ThemeId>(currentTheme());
  const choose = (id: ThemeId) => {
    setTheme(id);
    setCur(id);
  };
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Cor do programa</h3>
      <p className="muted small" style={{ marginTop: 0 }}>
        A escolha muda logo e fica guardada neste dispositivo (no iPad e no computador pode ter cores diferentes). Todas as cores foram verificadas para serem fáceis de ler.
      </p>
      <div className="themes">
        {THEMES.map((t) => (
          <button key={t.id} type="button" className={`theme-card${cur === t.id ? ' on' : ''}`} onClick={() => choose(t.id)} aria-pressed={cur === t.id}>
            <div className="theme-preview">
              <div className="pv-side" style={{ background: t.dark }}>
                <i style={{ width: '70%' }} />
                <i style={{ width: '50%', background: t.primary }} />
                <i style={{ width: '60%' }} />
              </div>
              <div className="pv-main" style={{ background: t.bg }}>
                <span className="pv-btn" style={{ background: t.primary }} />
                <span className="pv-line" />
                <span className="pv-line" style={{ width: '60%' }} />
              </div>
            </div>
            <strong>
              {t.name} {cur === t.id && <span className="badge green">em uso</span>}
            </strong>
            <span className="muted small">{t.desc}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function AtTab() {
  return <div className="card">Em preparação.</div>;
}
