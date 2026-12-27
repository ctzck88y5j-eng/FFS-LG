import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, openFile, post, put } from '../lib/api';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { n2 } from '../lib/format';
import { Badge, DataTable, Field, Modal, PageHead, Tabs, useAction, useForm } from '../components/ui';
import { ProfilesTab, UsersTab } from './settings/Users';
import { ManualTab } from './settings/Manual';
import { currentTheme, setTheme, THEMES, type ThemeId } from '../lib/theme';

type Tab =
  | 'testes'
  | 'empresa'
  | 'series'
  | 'iva'
  | 'vendedores'
  | 'marcas'
  | 'utilizadores'
  | 'perfis'
  | 'importar'
  | 'auditoria'
  | 'aparencia'
  | 'familias'
  | 'parceiros'
  | 'viaturas'
  | 'at'
  | 'manual';

export function Settings() {
  const { can, company } = useAuth();
  const { data: version } = useQuery({ queryKey: ['version'], queryFn: () => get<{ version: string; build: string; builtAt: string | null }>('/auth/version') });
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'empresa';
  if ((tab as string) === 'vendedores') return <Navigate to="/rh?tab=colaboradores" replace />;
  if (tab === 'familias') return <Navigate to="/logistica/familias" replace />;
  if (tab === 'series') return <Navigate to="/financeiro/fiscal/series/gestao" replace />;
  if (tab === 'parceiros') return <Navigate to="/compras/fornecedores/parceiros" replace />;
  if (tab === 'marcas') return <Navigate to="/logistica/marcas" replace />;
  if (tab === 'viaturas') return <Navigate to="/logistica/tms/frota" replace />;
  if ((tab as string) === 'transportadores') return <Navigate to="/logistica/operador?tab=transportadores" replace />;
  const setTab = (t: Tab) => setParams({ tab: t }, { replace: true });
  return (
    <>
      <PageHead
        title="Configuração"
        sub={version ? `Versão ${version.version} · atualização ${version.builtAt ? new Date(version.builtAt).toLocaleString('pt-PT') : version.build}` : undefined}
      />
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          ['empresa', 'Empresa'],
          ['aparencia', 'Aparência'],
          ['iva', 'Taxas de IVA'],
          ['at', 'Comunicação AT'],
          ['utilizadores', 'Utilizadores'],
          ['perfis', 'Perfis e permissões'],
          ['importar', 'Importar / exportar'],
          ['auditoria', 'Registo de atividade'],
          ['testes', 'Empresa de testes'],
          ['manual', '📖 Manual'],
        ]}
      />
      {!can('MANAGER') && tab !== 'manual' && <div className="alert">Só pode consultar. Alterações exigem perfil de gestor ou administrador.</div>}
      {tab === 'manual' && <ManualTab company={company?.name} />}
      {tab === 'empresa' && <CompanyTab />}
      {tab === 'aparencia' && <AppearanceTab />}
      {tab === 'testes' && <SandboxTab />}
      {tab === 'iva' && <TaxesTab />}
      {tab === 'at' && <AtTab />}
      {tab === 'utilizadores' && <UsersTab />}
      {tab === 'perfis' && <ProfilesTab />}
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
    <>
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
      <div className="grid grid-2 mt">
        <LogoCard logo={data.logo} readOnly={!can('ADMIN')} />
        <PrintCard key={JSON.stringify(data.printSettings)} data={data} readOnly={!can('ADMIN')} />
      </div>
    </>
  );
}

/** Lê a imagem e reduz para no máximo 800 × 240 px (o PDF só precisa disso) */
function shrinkImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 800 / img.width, 240 / img.height);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * k));
      c.height = Math.max(1, Math.round(img.height * k));
      const ctx = c.getContext('2d')!;
      const jpeg = file.type === 'image/jpeg';
      if (jpeg) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
      }
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(jpeg ? c.toDataURL('image/jpeg', 0.9) : c.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('Não foi possível ler a imagem (use PNG ou JPEG)'));
    img.src = url;
  });
}

function LogoCard({ logo, readOnly }: { logo: string | null; readOnly: boolean }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const save = (v: string | null) =>
    run(
      async () => {
        await put('/company/logo', { logo: v });
        qc.invalidateQueries({ queryKey: ['company'] });
      },
      v ? 'Logótipo guardado' : 'Logótipo retirado',
    );
  return (
    <div className="card">
      <h2>Logótipo</h2>
      <p className="muted small">
        Aparece no cabeçalho de faturas, notas de crédito, guias, recibos e restantes documentos. Use PNG (com fundo transparente) ou JPEG, de preferência horizontal.
      </p>
      <div className="logo-preview">{logo ? <img src={logo} alt="Logótipo" /> : <span className="muted">Sem logótipo</span>}</div>
      {!readOnly && (
        <div className="row" style={{ gap: 8 }}>
          <label className="btn primary">
            {logo ? 'Mudar logótipo' : 'Importar logótipo'}
            <input
              type="file"
              accept="image/png,image/jpeg"
              hidden
              disabled={busy}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                try {
                  save(await shrinkImage(file));
                } catch (err) {
                  alert((err as Error).message);
                }
              }}
            />
          </label>
          {logo && (
            <button className="btn" disabled={busy} onClick={() => confirm('Retirar o logótipo dos documentos?') && save(null)}>
              Retirar
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const LAYOUTS: Array<{ id: 'classico' | 'moderno' | 'simples'; name: string; text: string }> = [
  { id: 'classico', name: 'Clássico', text: 'Cores suaves, caixa do cliente com fundo' },
  { id: 'moderno', name: 'Moderno', text: 'Faixa e bloco de cor com o título' },
  { id: 'simples', name: 'Simples', text: 'Preto e branco, sem fundos (poupa tinta)' },
];

function LayoutMini({ id, color }: { id: string; color: string }) {
  const accent = id === 'simples' ? '#111' : color || (id === 'moderno' ? '#0f5c8c' : '#5f6f2a');
  const soft = id === 'simples' ? 'transparent' : `color-mix(in srgb, ${accent} 12%, white)`;
  return (
    <div className="layout-mini">
      {id === 'moderno' && <i style={{ left: 0, right: 0, top: 0, height: 4, background: accent }} />}
      <i style={{ left: 6, top: 9, width: 34, height: 7, background: '#cfd4da', borderRadius: 2 }} />
      <i style={{ left: 6, top: 19, width: 24, height: 3, background: '#e3e6ea' }} />
      {id === 'moderno' ? (
        <i style={{ right: 6, top: 8, width: 36, height: 16, background: accent, borderRadius: 3 }} />
      ) : (
        <i style={{ right: 6, top: 9, width: 26, height: 6, background: accent, borderRadius: 1 }} />
      )}
      <i style={{ right: 6, top: 29, width: 40, height: 14, background: soft, border: id === 'simples' ? '1px solid #111' : 'none', borderRadius: 2 }} />
      <i
        style={{
          left: 6,
          right: 6,
          top: 48,
          height: 5,
          background: id === 'simples' ? 'transparent' : id === 'moderno' ? accent : `color-mix(in srgb, ${accent} 60%, black)`,
          borderTop: id === 'simples' ? '1px solid #111' : 'none',
          borderBottom: id === 'simples' ? '1px solid #111' : 'none',
        }}
      />
      <i style={{ left: 6, right: 6, top: 57, height: 2, background: '#eceef1' }} />
      <i style={{ right: 6, top: 63, width: 26, height: 6, background: id === 'simples' ? 'transparent' : accent, border: id === 'simples' ? '1px solid #111' : 'none' }} />
    </div>
  );
}

function PrintCard({ data, readOnly }: { data: any; readOnly: boolean }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [v, setV] = useState<any>({ ...data.printSettings });
  const set = (k: string, x: unknown) => setV({ ...v, [k]: x });
  const d = data.defaults ?? {};
  return (
    <div className="card">
      <h2>Impressão dos documentos</h2>
      <div className="layout-choices">
        {LAYOUTS.map((l) => (
          <button key={l.id} type="button" disabled={readOnly} className={`layout-choice${v.layout === l.id ? ' active' : ''}`} onClick={() => set('layout', l.id)}>
            <LayoutMini id={l.id} color={v.color} />
            <b>{l.name}</b>
            <div className="muted small">{l.text}</div>
          </button>
        ))}
      </div>
      {v.layout !== 'simples' && (
        <div className="row mt" style={{ gap: 8, alignItems: 'center' }}>
          <span>Cor de destaque</span>
          <input
            type="color"
            style={{ width: 56, height: 34, padding: 2, flex: 'none' }}
            disabled={readOnly}
            value={v.color || (v.layout === 'moderno' ? '#0f5c8c' : '#5f6f2a')}
            onChange={(e) => set('color', e.target.value)}
          />
          {v.color && (
            <button className="btn small" disabled={readOnly} onClick={() => set('color', '')}>
              Cor original
            </button>
          )}
        </div>
      )}
      <h3 className="mt">Textos nos documentos</h3>
      <label className="check" style={{ display: 'flex', marginTop: 6 }}>
        <input type="checkbox" disabled={readOnly} checked={v.showGoods} onChange={(e) => set('showGoods', e.target.checked)} /> Bens colocados à disposição do cliente (faturas e
        notas de débito)
      </label>
      {v.showGoods && (
        <>
          <textarea rows={2} disabled={readOnly} placeholder={d.goodsText} value={v.goodsText} onChange={(e) => set('goodsText', e.target.value)} style={{ width: '100%' }} />
          <label className="check" style={{ display: 'flex', marginTop: 6 }}>
            <input type="checkbox" disabled={readOnly} checked={v.goodsOnGuides} onChange={(e) => set('goodsOnGuides', e.target.checked)} /> Também nas guias de transporte e de
            remessa
          </label>
        </>
      )}
      <label className="check" style={{ display: 'flex', marginTop: 12 }}>
        <input type="checkbox" disabled={readOnly} checked={v.showRgpd} onChange={(e) => set('showRgpd', e.target.checked)} /> Proteção de dados (RGPD) nos documentos dos clientes
      </label>
      {v.showRgpd && (
        <textarea rows={4} disabled={readOnly} placeholder={d.rgpdText} value={v.rgpdText} onChange={(e) => set('rgpdText', e.target.value)} style={{ width: '100%' }} />
      )}
      <Field label="Texto livre no fim dos documentos (opcional, ex.: condições de venda)">
        <textarea rows={2} disabled={readOnly} maxLength={600} value={v.footerText} onChange={(e) => set('footerText', e.target.value)} />
      </Field>
      <p className="muted small">
        Deixe o texto vazio para usar o texto-modelo (em cinzento). Pode usar {'{empresa}'}, {'{nif}'}, {'{email}'}, {'{telefone}'} e, nos bens, {'{data}'} — a data da fatura ou do
        início do transporte (art. 36.º, n.º 5, al. f) do CIVA).
      </p>
      <div className="row" style={{ gap: 8 }}>
        {!readOnly && (
          <button
            className="btn primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await put('/company/print', v);
                qc.invalidateQueries({ queryKey: ['company'] });
              }, 'Impressão guardada')
            }
          >
            Guardar
          </button>
        )}
        <button className="btn" onClick={() => run(() => openFile(`/documents/print-sample?layout=${v.layout}&color=${encodeURIComponent(v.color || '')}`))}>
          Pré-visualizar com a última fatura
        </button>
      </div>
    </div>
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
    ['swift', 'BIC/SWIFT do banco (ex.: BBPIPTPL)'],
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
      <div className="alert info mt">O stock nunca pode ficar negativo: as saídas sem stock suficiente são sempre bloqueadas.</div>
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

export function SimpleCrud({
  endpoint,
  title,
  fields,
  flags = [],
  selects = [],
  blank,
  hint,
  upper = [],
  auto = [],
}: {
  endpoint: string;
  title: string;
  fields: Array<[string, string]>;
  flags?: Array<[string, string]>;
  /** [campo, rótulo, endpoint das opções (id, name)] */
  selects?: Array<[string, string, string]>;
  blank: Record<string, any>;
  hint?: ReactNode;
  /** campos escritos sempre em maiúsculas (ex.: matrícula) */
  upper?: string[];
  /** campos atribuídos pelo sistema (ex.: código): só de leitura e não enviados */
  auto?: string[];
}) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { data } = useQuery({ queryKey: [endpoint], queryFn: () => get(endpoint) });
  const sel = selects[0];
  const { data: options = [] } = useQuery({ queryKey: [sel?.[2] ?? 'none'], queryFn: () => get(sel![2]), enabled: !!sel });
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
            ...selects.map(([k, l]) => ({ h: l, r: (r: any) => options.find((o: any) => o.id === r[k])?.name ?? '' })),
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
                  const body = Object.fromEntries([...fields.map(([k]) => k).filter((k) => !auto.includes(k)), ...flags.map(([k]) => k), 'active'].map((k) => [k, edit[k]]));
                  selects.forEach(([k]) => (body[k] = edit[k] || null));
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
                <input
                  value={auto.includes(k) && !edit.id ? '' : (edit[k] ?? '')}
                  disabled={auto.includes(k)}
                  placeholder={auto.includes(k) ? 'Atribuído automaticamente' : undefined}
                  autoCapitalize={upper.includes(k) ? 'characters' : undefined}
                  style={upper.includes(k) ? { textTransform: 'uppercase' } : undefined}
                  onChange={(e) => setEdit({ ...edit, [k]: upper.includes(k) ? e.target.value.toUpperCase() : e.target.value })}
                />
              </Field>
            ))}
            {selects.map(([k, l]) => (
              <Field key={k} label={l}>
                <select value={edit[k] ?? ''} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })}>
                  <option value="">—</option>
                  {options.map((o: any) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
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

function ImportTab() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const [result, setResult] = useState<any>(null);
  const [setStock, setSetStock] = useState(true);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const upload = (kind: 'customers' | 'products' | 'sales-history' | 'open-items') => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    run(async () => {
      const buf = await file.arrayBuffer();
      // Programas de faturação portugueses exportam muitas vezes em Windows-1252
      let csv = new TextDecoder('utf-8').decode(buf);
      if (csv.includes('�')) csv = new TextDecoder('windows-1252').decode(buf);
      const r = await post(`/import/${kind}`, kind === 'open-items' ? { csv, replace: replaceOpen } : kind === 'sales-history' ? { csv } : { csv, setStock });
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
  const template = (name: string, rows: string[][]) => {
    const csv = '\ufeff' + rows.map((r) => r.join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const ImportOnly = ({ kind, tpl }: { kind: 'sales-history' | 'open-items'; tpl: () => void }) => (
    <div className="row mt" style={{ flexWrap: 'wrap' }}>
      <button className="btn" onClick={tpl}>
        ⬇ Modelo (ficheiro de exemplo)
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
          Colunas:{' '}
          <code>
            codigo, descricao, tipo, unidade, unidades, unidade venda, unidade compra, preco, iva, custo, stock, stock minimo, peso kg, familia, marca, fornecedor, nif fornecedor,
            corredor, rack, nivel, ean, ativo
          </code>
          .
          <br />• <strong>unidade</strong>: a unidade base (UN, GR, CX, KG, L…). <strong>unidades</strong>: as embalagens e quantas unidades base têm, ex.:{' '}
          <code>CX=6 | PAL=600</code>; a unidade de venda e de compra têm de ser uma delas.
          <br />• <strong>familia</strong> pode vir com o caminho completo (ex.: <code>Bebidas &gt; Vinhos &gt; Tintos</code>) e a <strong>marca</strong> com a sub-marca (ex.:{' '}
          <code>Quinta do Vale &gt; Reserva</code>).
          <br />• <strong>fornecedor</strong> (nome, código ou NIF na coluna <em>nif fornecedor</em>) tem de existir em Compras › Fornecedores; se for parceiro, o artigo entra nas
          reposições. Sem marca, é atribuída pelo prefixo do código.
        </p>
        <label className="field check">
          <input type="checkbox" checked={setStock} onChange={(e) => setSetStock(e.target.checked)} /> Ao importar, acertar o stock do armazém principal para a quantidade do
          ficheiro
        </label>
        <Actions kind="products" name="artigos" />
      </div>
      <div className="card" style={{ gridColumn: '1 / -1' }}>
        <h2>Dados de outro programa de faturação</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          Para começar a trabalhar com o histórico e as dívidas dos clientes. Importe primeiro clientes e artigos. Os dois ficheiros juntam-se pelo <strong>n.º da fatura</strong>{' '}
          (ex.: <code>FT A/123</code>), em qualquer ordem: a fatura do histórico fica com o valor em aberto, e uma fatura em aberto sem histórico fica só com o total. Os documentos
          importados aparecem nas análises, na ficha do cliente e nos documentos pendentes (recebem-se com recibos deste programa), mas{' '}
          <strong>não entram no SAF-T nem na comunicação à AT, não se anulam e não mexem no stock</strong> — já foram comunicados pelo programa anterior.
        </p>
      </div>
      <div className="card">
        <h2>Histórico de vendas</h2>
        <p className="muted small">
          Uma linha por artigo de cada fatura. Colunas:{' '}
          <code>documento, data, codigo cliente, nif, cliente, artigo, descricao, quantidade, unidade, preco, desconto, iva, total, vendedor</code>. Basta o preço ou o total (s/
          IVA) da linha. Tipos aceites: FT, FS, FR, NC, ND. As faturas do histórico ficam pagas, salvo se constarem dos documentos em aberto.
        </p>
        <ImportOnly
          kind="sales-history"
          tpl={() =>
            template('modelo_historico_vendas.csv', [
              ['documento', 'data', 'codigo cliente', 'nif', 'cliente', 'artigo', 'descricao', 'quantidade', 'unidade', 'preco', 'desconto', 'iva', 'total', 'vendedor'],
              ['FT A/1520', '15-03-2025', 'C001', '500000000', 'Cliente Exemplo, Lda', 'ART001', 'Artigo de exemplo', '12', 'UN', '3,50', '5', '23', '39,90', 'V1'],
              ['FT A/1520', '15-03-2025', 'C001', '500000000', 'Cliente Exemplo, Lda', 'ART002', 'Outro artigo', '2', 'CX', '18,00', '0', '23', '36,00', 'V1'],
            ])
          }
        />
      </div>
      <div className="card">
        <h2>Documentos em aberto</h2>
        <p className="muted small">
          Uma linha por fatura (ou nota de crédito) por pagar. Colunas: <code>documento, data, vencimento, codigo cliente, nif, cliente, total, em aberto</code>. As notas de
          crédito ficam como crédito do cliente.
        </p>
        <label className="field check">
          <input type="checkbox" checked={replaceOpen} onChange={(e) => setReplaceOpen(e.target.checked)} /> Substituir: as faturas importadas que não estejam neste ficheiro passam
          a pagas
        </label>
        <ImportOnly
          kind="open-items"
          tpl={() =>
            template('modelo_documentos_em_aberto.csv', [
              ['documento', 'data', 'vencimento', 'codigo cliente', 'nif', 'cliente', 'total', 'em aberto'],
              ['FT A/1520', '15-03-2025', '14-04-2025', 'C001', '500000000', 'Cliente Exemplo, Lda', '93,35', '50,00'],
              ['NC A/88', '20-03-2025', '', 'C001', '500000000', 'Cliente Exemplo, Lda', '12,30', '12,30'],
            ])
          }
        />
      </div>
      {result && (
        <div className="card">
          <h3>Resultado</h3>
          {result.kind === 'sales-history' ? (
            <p>
              {result.rows} linhas · {result.documents} documentos: {result.created} novos, {result.completed} completados (já estavam em aberto), {result.skipped} já importados ·{' '}
              {result.lines} linhas de artigos · {result.customersCreated} clientes criados
            </p>
          ) : result.kind === 'open-items' ? (
            <p>
              {result.rows} documentos · {result.created} novos · {result.updated} atualizados{result.cleared ? ` · ${result.cleared} passaram a pagos` : ''} ·{' '}
              {result.customersCreated} clientes criados · total em aberto {n2(result.totalOpen)} €
            </p>
          ) : (
            <p>
              {result.rows} linhas · {result.created} criados · {result.updated} atualizados{result.stockSet != null && ` · ${result.stockSet} acertos de stock`}
            </p>
          )}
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

const AT_STATUS: Record<string, [string, string]> = {
  PENDING: ['Por enviar', 'orange'],
  OK: ['Aceite pela AT', 'green'],
  ERROR: ['Erro', 'red'],
  SIMULATED: ['Simulado', 'blue'],
  READY: ['Pronto a submeter', 'orange'],
};
const AT_KIND: Record<string, string> = { INVOICE: 'Fatura', TRANSPORT: 'Doc. transporte', SAFT: 'SAF-T mensal' };

function readFileAs(file: File, as: 'text' | 'base64') {
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(as === 'text' ? String(r.result) : (String(r.result).split(',')[1] ?? ''));
    r.onerror = () => reject(r.error);
    if (as === 'text') r.readAsText(file);
    else r.readAsDataURL(file);
  });
}

function AtTab() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { data: st } = useQuery({ queryKey: ['at-settings'], queryFn: () => get<any>('/at/settings') });
  const { data: subs } = useQuery({ queryKey: ['at-subs'], queryFn: () => get<any[]>('/at/submissions'), refetchInterval: 20_000 });
  const [f, setF] = useState<any>(null);
  const v = f ?? st;
  if (!v) return null;
  const set = (k: string, val: unknown) => setF({ ...v, [k]: val });
  const admin = can('ADMIN');
  const save = () =>
    run(async () => {
      const body: any = {
        invoiceMode: v.invoiceMode,
        transportMode: v.transportMode,
        monthlyDay: Number(v.monthlyDay),
        environment: v.environment,
        username: v.username || undefined,
        password: v.password || undefined,
        atPublicKey: v.atPublicKey || undefined,
        clientCert: v.clientCert || undefined,
        clientCertPassword: v.clientCertPassword || undefined,
        invoiceUrl: v.invoiceUrl ?? '',
        transportUrl: v.transportUrl ?? '',
      };
      await put('/at/settings', body);
      setF(null);
      qc.invalidateQueries({ queryKey: ['at-settings'] });
    }, 'Configuração da AT guardada');
  const runMonthly = () =>
    run(async () => {
      await post('/at/monthly', {});
      qc.invalidateQueries({ queryKey: ['at-subs'] });
    }, 'SAF-T do mês anterior gerado');
  const retry = (id: string) =>
    run(async () => {
      await post(`/at/submissions/${id}/retry`, {});
      qc.invalidateQueries({ queryKey: ['at-subs'] });
    });
  const Opt = ({ k, value, title, children }: { k: string; value: string; title: string; children: ReactNode }) => (
    <label className={`at-opt ${v[k] === value ? 'on' : ''}`}>
      <input type="radio" name={k} checked={v[k] === value} disabled={!admin} onChange={() => set(k, value)} />
      <div>
        <strong>{title}</strong>
        <div className="muted small">{children}</div>
      </div>
    </label>
  );
  return (
    <>
      {st.forcedSimulation && (
        <div className="alert info" style={{ marginBottom: 12 }}>
          Empresa de testes: a comunicação funciona sempre em <strong>simulação</strong> — pode experimentar os modos à vontade, nada é enviado à AT.
        </div>
      )}
      <div className="grid grid-2">
        <div className="card">
          <h2>Faturas, notas de crédito e de débito</h2>
          <Opt k="invoiceMode" value="REALTIME" title="Na hora (automático)">
            Cada documento é comunicado à AT por webservice logo a seguir à emissão. Se a AT não responder, o programa volta a tentar sozinho.
          </Opt>
          <Opt k="invoiceMode" value="MONTHLY" title="No fim do mês (SAF-T mensal automático)">
            No dia escolhido, o programa gera o SAF-T de faturação do mês anterior e deixa-o pronto a descarregar e submeter (lista «Comunicações», abaixo).
          </Opt>
          {v.invoiceMode === 'MONTHLY' && (
            <Field label="Dia do mês para gerar o SAF-T do mês anterior">
              <input type="number" min={1} max={28} value={v.monthlyDay} disabled={!admin} onChange={(e) => set('monthlyDay', e.target.value)} />
            </Field>
          )}
          {v.invoiceMode === 'MONTHLY' && st.nextMonthly && (
            <p className="muted small">Próxima geração: {st.nextMonthly.split('-').reverse().join('/')}. Confirme sempre o prazo legal em vigor.</p>
          )}
          <Opt k="invoiceMode" value="MANUAL" title="Manual">
            Nada é automático: gera o SAF-T em Análise › Relatórios e SAF-T e submete-o no Portal das Finanças.
          </Opt>
        </div>
        <div className="card">
          <h2>Documentos de transporte (guias)</h2>
          <Opt k="transportMode" value="REALTIME" title="Na hora (automático)">
            A guia é comunicada logo após a emissão, antes do início do transporte, e o código AT fica registado no documento e impresso.
          </Opt>
          <Opt k="transportMode" value="MANUAL" title="Manual">
            Comunica no Portal das Finanças e regista o código AT na guia.
          </Opt>
          <p className="muted small">As guias têm de ser comunicadas antes de a mercadoria sair; não há envio mensal para guias.</p>
        </div>
      </div>
      <div className="card mt">
        <h2>Ligação à AT</h2>
        <div className="form-grid">
          <Field label="Ambiente">
            <select value={v.environment} disabled={!admin || st.forcedSimulation} onChange={(e) => set('environment', e.target.value)}>
              <option value="SIMULATION">Simulação (nada sai do programa)</option>
              <option value="TEST">Testes da AT</option>
              <option value="PRODUCTION">Produção</option>
            </select>
          </Field>
          <Field label="Subutilizador (NIF/n.º)">
            <input value={v.username ?? ''} disabled={!admin} placeholder="123456789/1" onChange={(e) => set('username', e.target.value)} />
          </Field>
          <Field label={st.hasPassword ? 'Senha (guardada — preencha só para mudar)' : 'Senha do subutilizador'}>
            <input type="password" autoComplete="new-password" value={v.password ?? ''} disabled={!admin} onChange={(e) => set('password', e.target.value)} />
          </Field>
          <Field label={st.hasPublicKey ? 'Chave pública da AT ✓ (substituir)' : 'Chave pública da AT (.pem/.cer)'}>
            <input
              type="file"
              accept=".pem,.cer,.crt,.txt"
              disabled={!admin}
              onChange={async (e) => e.target.files?.[0] && set('atPublicKey', await readFileAs(e.target.files[0], 'text'))}
            />
          </Field>
          <Field label={st.hasCertificate ? 'Certificado de cliente ✓ (substituir)' : 'Certificado de cliente (.pfx)'}>
            <input
              type="file"
              accept=".pfx,.p12"
              disabled={!admin}
              onChange={async (e) => e.target.files?.[0] && set('clientCert', await readFileAs(e.target.files[0], 'base64'))}
            />
          </Field>
          <Field label="Senha do certificado">
            <input type="password" autoComplete="new-password" value={v.clientCertPassword ?? ''} disabled={!admin} onChange={(e) => set('clientCertPassword', e.target.value)} />
          </Field>
        </div>
        <p className="muted small">
          O subutilizador cria-se no Portal das Finanças com a permissão de comunicação de faturas/documentos de transporte. A chave pública e o certificado são fornecidos pela AT
          ao produtor do software certificado. Senhas e certificado ficam guardados cifrados e nunca são mostrados.
        </p>
        {admin && (
          <div className="row mt">
            <button className="btn primary" disabled={busy || !f} onClick={save}>
              Guardar
            </button>
            {f && (
              <button className="btn" onClick={() => setF(null)}>
                Desfazer
              </button>
            )}
          </div>
        )}
      </div>
      <div className="card flush mt">
        <div className="row" style={{ padding: 12, justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>Comunicações</h2>
          {can('MANAGER') && (
            <button className="btn" disabled={busy} onClick={runMonthly}>
              Gerar SAF-T do mês anterior agora
            </button>
          )}
        </div>
        <DataTable
          rows={subs}
          empty="Ainda não houve comunicações."
          columns={[
            { h: 'Data', r: (x: any) => new Date(x.sentAt ?? x.createdAt).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' }) },
            { h: 'Tipo', r: (x: any) => AT_KIND[x.kind] ?? x.kind },
            { h: 'Documento', r: (x: any) => x.reference },
            { h: 'Ambiente', r: (x: any) => ({ SIMULATION: 'Simulação', TEST: 'Testes', PRODUCTION: 'Produção' })[x.environment as string] ?? x.environment },
            { h: 'Estado', r: (x: any) => <Badge label={AT_STATUS[x.status]?.[0] ?? x.status} color={AT_STATUS[x.status]?.[1]} /> },
            { h: 'Resposta', r: (x: any) => <span className="small">{[x.atCode && `Código ${x.atCode}`, x.message].filter(Boolean).join(' · ')}</span> },
            {
              h: '',
              r: (x: any) => (
                <div className="row" style={{ gap: 6 }}>
                  {x.fileName && (
                    <button className="btn small" onClick={() => run(() => openFile(`/at/submissions/${x.id}/file`, x.fileName))}>
                      ⬇ XML
                    </button>
                  )}
                  {['ERROR', 'PENDING'].includes(x.status) && x.kind !== 'SAFT' && can('MANAGER') && (
                    <button className="btn small" onClick={() => retry(x.id)}>
                      Tentar de novo
                    </button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </div>
    </>
  );
}

/** Marcas dos artigos (Logística › Artigos › Marcas) */
export function BrandsCrud() {
  return (
    <SimpleCrud
      endpoint="/brands"
      title="marca"
      hint="Marcas dos artigos (uma marca pode ser sub-marca de outra, ex.: Mateus › Mateus Rosé). O prefixo do código de artigo associa automaticamente os artigos importados à marca."
      fields={[
        ['code', 'Código'],
        ['name', 'Nome'],
        ['productCodePrefix', 'Prefixo do código de artigo'],
      ]}
      selects={[['parentId', 'Sub-marca de', '/brands']]}
      auto={['code']}
      blank={{ code: '', name: '', productCodePrefix: '', parentId: '', active: true }}
    />
  );
}

/** Parceiros (Compras › Fornecedores › Parceiros) */
export function PartnersCrud() {
  return (
    <>
      <PageHead title="🤝 Parceiros" sub="Casas representadas e fornecedores principais, em separado das marcas" />
      <SimpleCrud
        endpoint="/partners"
        title="parceiro"
        hint="Parceiros (ex.: casas representadas ou fornecedores principais), em separado das marcas. A forma mais simples: na ficha do fornecedor, marque «Parceiro» — o parceiro é criado e recebe os artigos desse fornecedor. O prefixo do código de artigo associa automaticamente os artigos importados ao parceiro (ex.: U81)."
        fields={[
          ['code', 'Código'],
          ['name', 'Nome'],
          ['taxId', 'NIF'],
          ['productCodePrefix', 'Prefixo do código de artigo'],
        ]}
        blank={{ code: '', name: '', taxId: '', productCodePrefix: '', active: true }}
      />
    </>
  );
}
