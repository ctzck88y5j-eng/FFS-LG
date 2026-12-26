import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, post, put } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Badge, DataTable, Field, Modal, PageHead, Tabs, useAction } from '../components/ui';
import { eur } from '../lib/format';
import { InviteLink } from './Invite';

type Tab = 'clientes' | 'leituras' | 'produtor' | 'utilizadores';

/**
 * Administração da plataforma (fornecedor do programa): empresas-cliente, suspensão por falta de pagamento,
 * limite de utilizadores, convites aos administradores e dados do produtor do software (certificação AT).
 */
export function Platform() {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>('clientes');
  if (!user?.isPlatformAdmin) return <div className="empty">Só para o administrador da plataforma.</div>;
  return (
    <>
      <PageHead title="Administração da plataforma" sub="Empresas-cliente, acessos e dados do produtor do software" />
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          ['clientes', 'Empresas-cliente'],
          ['leituras', 'Leituras de faturas (débito)'],
          ['produtor', 'Dados do produtor (AT)'],
          ['utilizadores', 'Utilizadores'],
        ]}
      />
      {tab === 'clientes' && <Clients />}
      {tab === 'leituras' && <AiReads />}
      {tab === 'produtor' && <Producer />}
      {tab === 'utilizadores' && <PlatformUsers />}
    </>
  );
}

function Clients() {
  const qc = useQueryClient();
  const { reload } = useAuth();
  const { run, busy } = useAction();
  const { data = [] } = useQuery({ queryKey: ['platform-companies'], queryFn: () => get<any[]>('/platform/companies') });
  const [show, setShow] = useState<'todas' | 'ativas' | 'suspensas'>('todas');
  const [creating, setCreating] = useState<any>(null);
  const [edit, setEdit] = useState<any>(null);
  const [invite, setInvite] = useState<any>(null);
  const main = data.filter((c) => !c.isSandbox && !c.certTest);
  const rows = main.filter((c) => show === 'todas' || (show === 'ativas' ? c.status !== 'SUSPENDED' : c.status === 'SUSPENDED'));
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['platform-companies'] });
    await reload();
  };
  return (
    <>
      <div className="grid grid-4" style={{ marginBottom: 12 }}>
        <div className="kpi">
          <div className="label">Empresas-cliente</div>
          <div className="value">{main.length}</div>
        </div>
        <div className="kpi">
          <div className="label">Ativas</div>
          <div className="value">{main.filter((c) => c.status !== 'SUSPENDED').length}</div>
        </div>
        <div className="kpi">
          <div className="label">Suspensas</div>
          <div className="value">{main.filter((c) => c.status === 'SUSPENDED').length}</div>
        </div>
        <div className="kpi">
          <div className="label">Utilizadores (clientes)</div>
          <div className="value">{main.reduce((a, c) => a + Number(c.users), 0)}</div>
        </div>
      </div>
      <div className="card flush">
        <div className="row" style={{ padding: 12, gap: 8 }}>
          <button
            className="btn primary"
            onClick={() => setCreating({ name: '', taxId: '', fiscalRegion: 'PT', adminEmail: '', adminName: '', maxUsers: 0, platformNotes: '', joinAsSupport: false })}
          >
            + Nova empresa-cliente
          </button>
          <select style={{ width: 'auto' }} value={show} onChange={(e) => setShow(e.target.value as never)}>
            <option value="todas">Todas</option>
            <option value="ativas">Ativas</option>
            <option value="suspensas">Suspensas</option>
          </select>
        </div>
        <DataTable
          rows={rows}
          onRow={(c: any) => setEdit({ ...c, suspendedReason: c.suspendedReason ?? '' })}
          columns={[
            { h: 'Empresa', r: (c: any) => <b>{c.name}</b> },
            { h: 'NIF', r: (c: any) => c.taxId },
            { h: 'Estado', r: (c: any) => (c.status === 'SUSPENDED' ? <Badge color="red" label="Suspensa" /> : <Badge color="green" label="Ativa" />) },
            { h: 'Administradores', r: (c: any) => c.admins || (c.pendingInvites ? <span className="muted">convite pendente</span> : <span className="muted">—</span>) },
            { h: 'Utilizadores', r: (c: any) => `${c.users}${c.maxUsers ? ` / ${c.maxUsers}` : ''}${c.pendingInvites ? ` (+${c.pendingInvites} conv.)` : ''}`, num: true },
            { h: 'Documentos', r: (c: any) => c.documents, num: true },
            { h: 'Último doc.', r: (c: any) => (c.lastDocument ? new Date(c.lastDocument).toLocaleDateString('pt-PT') : '—') },
            { h: 'Cliente desde', r: (c: any) => new Date(c.createdAt).toLocaleDateString('pt-PT') },
            { h: 'Suporte', r: (c: any) => (c.member ? <Badge color="blue" label="Tem acesso" /> : '') },
          ]}
        />
      </div>

      {creating && (
        <Modal
          title="Nova empresa-cliente"
          onClose={() => setCreating(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy || !creating.name || !creating.taxId || !creating.adminEmail}
              onClick={() =>
                run(async () => {
                  const r = await post('/platform/companies', { ...creating, maxUsers: Number(creating.maxUsers) || 0 });
                  setCreating(null);
                  setInvite({ ...r.invite, company: r.company.name });
                  await refresh();
                }, 'Empresa criada')
              }
            >
              Criar e gerar convite
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Nome / firma">
              <input value={creating.name} onChange={(e) => setCreating({ ...creating, name: e.target.value })} />
            </Field>
            <Field label="NIF">
              <input inputMode="numeric" maxLength={9} value={creating.taxId} onChange={(e) => setCreating({ ...creating, taxId: e.target.value })} />
            </Field>
            <Field label="Espaço fiscal">
              <select value={creating.fiscalRegion} onChange={(e) => setCreating({ ...creating, fiscalRegion: e.target.value })}>
                <option value="PT">Continente</option>
                <option value="PT-AC">Açores</option>
                <option value="PT-MA">Madeira</option>
              </select>
            </Field>
            <Field label="Limite de utilizadores (0 = sem limite)">
              <input type="number" min={0} value={creating.maxUsers} onChange={(e) => setCreating({ ...creating, maxUsers: e.target.value })} />
            </Field>
            <Field label="Email do administrador do cliente">
              <input type="email" value={creating.adminEmail} onChange={(e) => setCreating({ ...creating, adminEmail: e.target.value })} />
            </Field>
            <Field label="Nome do administrador">
              <input value={creating.adminName} onChange={(e) => setCreating({ ...creating, adminName: e.target.value })} />
            </Field>
          </div>
          <Field label="Notas internas (plano, contrato, contactos — o cliente não as vê)">
            <textarea rows={3} value={creating.platformNotes} onChange={(e) => setCreating({ ...creating, platformNotes: e.target.value })} />
          </Field>
          <label className="check mt">
            <input type="checkbox" checked={creating.joinAsSupport} onChange={(e) => setCreating({ ...creating, joinAsSupport: e.target.checked })} /> Ter também acesso a esta
            empresa (suporte e configuração inicial)
          </label>
          <p className="muted small">
            A empresa é criada com o plano de contas, taxas de IVA, séries e perfis de acesso. O administrador do cliente recebe uma ligação de convite para criar a sua conta;
            depois convida a sua equipa em Configuração → Utilizadores.
          </p>
        </Modal>
      )}

      {edit && (
        <Modal
          title={edit.name}
          onClose={() => setEdit(null)}
          footer={
            <>
              {edit.member ? (
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => run(async () => (await post(`/platform/companies/${edit.id}/leave`), await refresh(), setEdit(null)), 'Acesso de suporte retirado')}
                >
                  Sair do suporte
                </button>
              ) : (
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => run(async () => (await post(`/platform/companies/${edit.id}/join`), await refresh(), setEdit(null)), 'Tem acesso à empresa (suporte)')}
                >
                  Entrar como suporte
                </button>
              )}
              <button
                className="btn"
                disabled={busy}
                onClick={() => {
                  const email = prompt('Email do novo administrador do cliente:');
                  if (email)
                    run(async () => {
                      const r = await post(`/platform/companies/${edit.id}/invite`, { email });
                      setInvite({ ...r, company: edit.name });
                      setEdit(null);
                      await refresh();
                    });
                }}
              >
                Convidar administrador
              </button>
              <button
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await put(`/platform/companies/${edit.id}`, {
                      status: edit.status,
                      suspendedReason: edit.suspendedReason,
                      maxUsers: Number(edit.maxUsers) || 0,
                      platformNotes: edit.platformNotes ?? '',
                      aiPricePerRead: String(edit.aiPricePerRead ?? '').trim() === '' ? null : String(edit.aiPricePerRead).trim(),
                      aiIncludedReads: String(edit.aiIncludedReads ?? '').trim() === '' ? null : Number(edit.aiIncludedReads),
                      aiMonthlyLimit: Number(edit.aiMonthlyLimit) || 0,
                    });
                    setEdit(null);
                    await refresh();
                  }, 'Guardado')
                }
              >
                Guardar
              </button>
            </>
          }
        >
          <p className="muted">
            NIF {edit.taxId} · {edit.users} utilizador(es) · {edit.documents} documento(s) · administradores: {edit.admins || '—'}
          </p>
          <div className="form-grid">
            <Field label="Estado">
              <select value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}>
                <option value="ACTIVE">Ativa</option>
                <option value="SUSPENDED">Suspensa (sem acesso)</option>
              </select>
            </Field>
            <Field label="Limite de utilizadores (0 = sem limite)">
              <input type="number" min={0} value={edit.maxUsers} onChange={(e) => setEdit({ ...edit, maxUsers: e.target.value })} />
            </Field>
          </div>
          <h3 className="mt">Leituras automáticas de faturas</h3>
          <div className="form-grid">
            <Field label="Preço por leitura € (vazio = o da plataforma)">
              <input inputMode="decimal" placeholder="da plataforma" value={edit.aiPricePerRead ?? ''} onChange={(e) => setEdit({ ...edit, aiPricePerRead: e.target.value })} />
            </Field>
            <Field label="Leituras incluídas por mês (vazio = as da plataforma)">
              <input type="number" min={0} placeholder="da plataforma" value={edit.aiIncludedReads ?? ''} onChange={(e) => setEdit({ ...edit, aiIncludedReads: e.target.value })} />
            </Field>
            <Field label="Limite de leituras por mês (0 = sem limite)">
              <input type="number" min={0} value={edit.aiMonthlyLimit ?? 0} onChange={(e) => setEdit({ ...edit, aiMonthlyLimit: e.target.value })} />
            </Field>
          </div>
          {edit.status === 'SUSPENDED' && (
            <Field label="Motivo mostrado ao cliente">
              <input
                maxLength={200}
                placeholder="Ex.: mensalidade em atraso"
                value={edit.suspendedReason}
                onChange={(e) => setEdit({ ...edit, suspendedReason: e.target.value })}
              />
            </Field>
          )}
          <Field label="Notas internas (o cliente não as vê)">
            <textarea rows={4} value={edit.platformNotes ?? ''} onChange={(e) => setEdit({ ...edit, platformNotes: e.target.value })} />
          </Field>
          {edit.status === 'SUSPENDED' && (
            <div className="alert">
              Com a empresa suspensa, os utilizadores do cliente deixam de entrar (os dados ficam guardados). A lei obriga a conservar os documentos durante 10 anos: se o contrato
              terminar, entregue ao cliente o SAF-T e as cópias dos documentos.
            </div>
          )}
        </Modal>
      )}

      {invite && (
        <Modal title="Convite criado" onClose={() => setInvite(null)}>
          <InviteLink path={invite.path} email={invite.email} company={invite.company} />
        </Modal>
      )}
    </>
  );
}

/** Contador mensal das leituras automáticas (Claude) por empresa-cliente, para debitar no fim do mês */
function AiReads() {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const now = new Date().toISOString().slice(0, 7);
  const [month, setMonth] = useState(now);
  const [pricing, setPricing] = useState<{ pricePerRead: string; includedReads: string } | null>(null);
  const { data } = useQuery({ queryKey: ['platform-ai-usage', month], queryFn: () => get<any>(`/platform/ai-usage?month=${month}`) });
  const usd = (v: unknown) => `${Number(v ?? 0).toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} US$`;
  return (
    <>
      <div className="row" style={{ gap: 12, marginBottom: 8, flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <div style={{ width: 220 }}>
          <Field label="Mês">
            <input type="month" value={month} max={now} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          </Field>
        </div>
        <button
          className="btn"
          onClick={() => setPricing({ pricePerRead: String(data?.pricePerRead ?? '0.20').replace('.', ','), includedReads: String(data?.includedReads ?? 0) })}
        >
          Preço geral…
        </button>
      </div>
      <p className="muted small" style={{ margin: '0 0 12px' }}>
        Preço geral: <strong>{eur(data?.pricePerRead)}</strong> por leitura (sem IVA) · {data?.includedReads ?? 0} leituras incluídas por mês. Cada empresa pode ter condições
        próprias em Empresas-cliente › empresa.
      </p>
      <div className="grid grid-4" style={{ marginBottom: 12 }}>
        <div className="kpi">
          <div className="label">Leituras no mês</div>
          <div className="value">{data?.totals.reads ?? 0}</div>
        </div>
        <div className="kpi">
          <div className="label">A debitar</div>
          <div className="value">{data?.totals.billable ?? 0}</div>
        </div>
        <div className="kpi">
          <div className="label">Valor a faturar (sem IVA)</div>
          <div className="value">{eur(data?.totals.amount)}</div>
        </div>
        <div className="kpi">
          <div className="label">Custo estimado da API</div>
          <div className="value">{usd(data?.totals.costUsd)}</div>
        </div>
      </div>
      <div className="card flush">
        <DataTable
          rows={data?.rows}
          exportTitle={`Leituras de faturas ${month}`}
          empty="Sem empresas-cliente."
          columns={[
            {
              h: 'Empresa',
              r: (c: any) => (
                <>
                  {c.name}
                  {c.status === 'SUSPENDED' && (
                    <>
                      {' '}
                      <Badge label="Suspensa" color="red" />
                    </>
                  )}
                  {c.custom && (
                    <>
                      {' '}
                      <Badge label="Condições próprias" />
                    </>
                  )}
                </>
              ),
            },
            { h: 'NIF', r: (c: any) => c.taxId },
            { h: 'Leituras', r: (c: any) => c.reads, num: true },
            { h: 'Falhadas', r: (c: any) => c.failed || '', num: true },
            { h: 'Incluídas', r: (c: any) => c.included, num: true },
            { h: 'A debitar', r: (c: any) => c.billable, num: true },
            { h: 'Preço', r: (c: any) => eur(c.price), num: true },
            { h: 'Valor', r: (c: any) => <strong>{eur(c.amount)}</strong>, num: true },
            { h: 'Custo API', r: (c: any) => usd(c.costUsd), num: true },
            { h: 'Limite', r: (c: any) => (c.limit ? `${c.reads}/${c.limit}` : '—'), num: true },
          ]}
        />
      </div>
      <p className="muted small mt">
        Conta cada fatura ou guia lida pelo Claude com sucesso (as leituras falhadas e a leitura só do código QR não contam). As leituras feitas na empresa de testes contam na
        empresa principal. O custo da API é uma estimativa, para controlar a margem. Exporte para Excel e fature o valor a cada cliente no fim do mês.
      </p>
      {pricing && (
        <Modal
          title="Preço geral das leituras"
          onClose={() => setPricing(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await put('/platform/ai-pricing', { pricePerRead: pricing.pricePerRead.trim(), includedReads: Number(pricing.includedReads) || 0 });
                  setPricing(null);
                  await qc.invalidateQueries({ queryKey: ['platform-ai-usage'] });
                }, 'Guardado')
              }
            >
              Guardar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Preço por leitura (€, sem IVA)">
              <input inputMode="decimal" value={pricing.pricePerRead} onChange={(e) => setPricing({ ...pricing, pricePerRead: e.target.value })} />
            </Field>
            <Field label="Leituras incluídas por mês">
              <input type="number" min={0} value={pricing.includedReads} onChange={(e) => setPricing({ ...pricing, includedReads: e.target.value })} />
            </Field>
          </div>
          <p className="muted small">Aplica-se a todas as empresas sem condições próprias, incluindo ao mês já em curso.</p>
        </Modal>
      )}
    </>
  );
}

function Producer() {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data } = useQuery({ queryKey: ['platform-producer'], queryFn: () => get('/platform/producer') });
  const [v, setV] = useState<any>(null);
  if (!data) return null;
  const f = v ?? {
    softwareName: data.saved?.softwareName ?? '',
    producerName: data.saved?.producerName ?? '',
    producerTaxId: data.saved?.producerTaxId ?? '',
    certificateNumber: data.saved?.certificateNumber ?? '',
  };
  const e = data.effective;
  const set = (k: string, x: string) => setV({ ...f, [k]: x });
  return (
    <div className="grid grid-2">
      <div className="card">
        <h2>Dados do produtor do software</h2>
        <p className="muted small">
          Aparecem no SAF-T (ProductCompanyTaxID, ProductID, SoftwareCertificateNumber), na comunicação das séries à AT e no rodapé de todos os documentos («Processado por programa
          certificado n.º …/AT»). Valem para todas as empresas desta instalação. Campos vazios usam as variáveis do servidor.
        </p>
        <div className="form-grid">
          <Field label="Nome do programa">
            <input maxLength={100} placeholder={e.name} value={f.softwareName} onChange={(x) => set('softwareName', x.target.value)} />
          </Field>
          <Field label="Empresa produtora (a sua empresa)">
            <input maxLength={200} value={f.producerName} onChange={(x) => set('producerName', x.target.value)} />
          </Field>
          <Field label="NIF do produtor">
            <input inputMode="numeric" maxLength={9} placeholder={e.producerTaxId} value={f.producerTaxId} onChange={(x) => set('producerTaxId', x.target.value)} />
          </Field>
          <Field label="N.º do certificado da AT">
            <input
              inputMode="numeric"
              maxLength={6}
              placeholder="0 = ainda não certificado"
              value={f.certificateNumber}
              onChange={(x) => set('certificateNumber', x.target.value)}
            />
          </Field>
        </div>
        <button
          className="btn primary mt"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await put('/platform/producer', f);
              setV(null);
              qc.invalidateQueries({ queryKey: ['platform-producer'] });
            }, 'Dados do produtor guardados')
          }
        >
          Guardar
        </button>
      </div>
      <div className="card">
        <h2>Em uso agora</h2>
        <table className="kv">
          <tbody>
            <tr>
              <th>Programa</th>
              <td>
                {e.name} {e.version}
              </td>
            </tr>
            <tr>
              <th>Produtor</th>
              <td>{e.producerName || <span className="muted">—</span>}</td>
            </tr>
            <tr>
              <th>NIF do produtor</th>
              <td>{e.producerTaxId === '999999990' ? <Badge color="red" label="Por preencher" /> : e.producerTaxId}</td>
            </tr>
            <tr>
              <th>Certificado AT</th>
              <td>{e.certificateNumber && e.certificateNumber !== '0' ? `n.º ${e.certificateNumber}/AT` : <Badge color="orange" label="Ainda não certificado" />}</td>
            </tr>
          </tbody>
        </table>
        <div className="alert info mt">
          <b>Pedido de certificação:</b> preencha primeiro o NIF do produtor (o da sua empresa). Depois use Financeiro → Fiscal → Certificação para gerar o kit de testes e o SAF-T
          de teste. O n.º do certificado só se preenche quando a AT o atribuir; a partir daí aparece em todos os documentos novos.
        </div>
      </div>
    </div>
  );
}

function PlatformUsers() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { run, busy } = useAction();
  const [edit, setEdit] = useState<any | null>(null);
  const { data = [] } = useQuery({ queryKey: ['platform-users'], queryFn: () => get<any[]>('/platform/users') });
  const refresh = () => qc.invalidateQueries({ queryKey: ['platform-users'] });
  const toggle = (u: any, k: 'isPlatformAdmin' | 'active') =>
    run(async () => {
      await put(`/platform/users/${u.id}`, { [k]: !u[k] });
      refresh();
    });
  return (
    <>
      <div className="row" style={{ justifyContent: 'flex-end', marginBottom: 12 }}>
        <button className="btn primary" onClick={() => setEdit({ name: '', email: '', password: '', isPlatformAdmin: false, companyId: '', profileId: '' })}>
          + Novo utilizador
        </button>
      </div>
      <div className="card flush">
        <DataTable
          rows={data}
          onRow={(u: any) => setEdit({ ...u, password: '' })}
          columns={[
            { h: 'Nome', r: (u: any) => u.name },
            { h: 'Email', r: (u: any) => u.email },
            { h: 'Empresas', r: (u: any) => u.companies || <span className="muted">—</span> },
            {
              h: 'Administrador da plataforma',
              r: (u: any) => (
                <label className="check" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={u.isPlatformAdmin} disabled={u.id === user?.id} onChange={() => toggle(u, 'isPlatformAdmin')} />{' '}
                  {u.isPlatformAdmin ? 'Sim' : 'Não'}
                </label>
              ),
            },
            {
              h: 'Conta',
              r: (u: any) => (
                <label className="check" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={u.active} disabled={u.id === user?.id} onChange={() => toggle(u, 'active')} /> {u.active ? 'Ativa' : 'Bloqueada'}
                </label>
              ),
            },
          ]}
        />
      </div>
      <p className="muted small mt">Toque num utilizador para o editar: nome, email, palavra-passe, empresas a que tem acesso e perfil em cada uma.</p>
      {edit && (
        <UserModal
          u={edit}
          self={edit.id === user?.id}
          busy={busy}
          onClose={() => setEdit(null)}
          onSave={(body: any) =>
            run(
              async () => {
                if (edit.id) await put(`/platform/users/${edit.id}`, body);
                else await post('/platform/users', body);
                setEdit(null);
                refresh();
              },
              edit.id ? 'Utilizador guardado' : 'Utilizador criado',
            )
          }
        />
      )}
    </>
  );
}

function UserModal({ u, self, busy, onClose, onSave }: { u: any; self: boolean; busy: boolean; onClose: () => void; onSave: (b: any) => void }) {
  const qc = useQueryClient();
  const { run } = useAction();
  const [f, setF] = useState<any>(u);
  const [add, setAdd] = useState({ companyId: '', profileId: '' });
  const isNew = !u.id;
  const { data: companiesList = [] } = useQuery({ queryKey: ['platform-companies'], queryFn: () => get<any[]>('/platform/companies') });
  const realCompanies = companiesList.filter((c: any) => !c.isSandbox);
  const { data: memberships = [] } = useQuery({
    queryKey: ['platform-user-companies', u.id],
    queryFn: () => get<any[]>(`/platform/users/${u.id}/companies`),
    enabled: !isNew,
  });
  const pickCompany = isNew ? f.companyId : add.companyId;
  const { data: profiles = [] } = useQuery({
    queryKey: ['platform-profiles', pickCompany],
    queryFn: () => get<any[]>(`/platform/companies/${pickCompany}/profiles`),
    enabled: !!pickCompany,
  });
  const memberChanged = (rows: any) => {
    qc.setQueryData(['platform-user-companies', u.id], rows);
    qc.invalidateQueries({ queryKey: ['platform-users'] });
  };
  const save = () => {
    const body: any = { name: f.name, email: f.email, isPlatformAdmin: !!f.isPlatformAdmin };
    if (f.password) body.password = f.password;
    if (isNew) {
      body.password = f.password;
      if (f.companyId) Object.assign(body, { companyId: f.companyId, profileId: f.profileId || undefined });
    }
    if (self) delete body.isPlatformAdmin;
    onSave(body);
  };
  const profileSelect = (value: string, onChange: (v: string) => void) => (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Administrador</option>
      {profiles
        .filter((p: any) => p.systemKey !== 'admin')
        .map((p: any) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
    </select>
  );
  return (
    <Modal
      title={isNew ? 'Novo utilizador' : `Utilizador · ${u.name}`}
      onClose={onClose}
      wide
      footer={
        <button className="btn primary" disabled={busy || !f.name || !f.email || (isNew && (f.password ?? '').length < 8)} onClick={save}>
          {isNew ? 'Criar utilizador' : 'Guardar'}
        </button>
      }
    >
      <div className="form-grid">
        <Field label="Nome">
          <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="Email (para entrar)">
          <input type="email" autoCapitalize="none" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </Field>
        <Field label={isNew ? 'Palavra-passe (mínimo 8)' : 'Nova palavra-passe (vazio = mantém)'}>
          <input type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        </Field>
        <Field label="Administrador da plataforma">
          <label className="check">
            <input type="checkbox" checked={!!f.isPlatformAdmin} disabled={self} onChange={(e) => setF({ ...f, isPlatformAdmin: e.target.checked })} /> Pode gerir empresas-cliente
            e utilizadores
          </label>
        </Field>
      </div>
      <h3 className="mt">Empresas</h3>
      {isNew ? (
        <div className="form-grid">
          <Field label="Empresa (opcional)">
            <select value={f.companyId} onChange={(e) => setF({ ...f, companyId: e.target.value, profileId: '' })}>
              <option value="">— nenhuma —</option>
              {realCompanies.map((c: any) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          {f.companyId && <Field label="Perfil">{profileSelect(f.profileId, (v) => setF({ ...f, profileId: v }))}</Field>}
        </div>
      ) : (
        <>
          <DataTable
            rows={memberships}
            empty="Sem acesso a nenhuma empresa."
            columns={[
              { h: 'Empresa', r: (m: any) => m.name },
              { h: 'NIF', r: (m: any) => m.taxId },
              { h: 'Perfil', r: (m: any) => m.profileName || ({ ADMIN: 'Administrador', MANAGER: 'Gestor', USER: 'Utilizador' } as Record<string, string>)[m.role] || m.role },
              {
                h: '',
                r: (m: any) => (
                  <button
                    className="btn small danger"
                    onClick={() =>
                      confirm(`Retirar o acesso de ${u.name} à empresa ${m.name}?`) &&
                      run(async () => memberChanged(await del(`/platform/users/${u.id}/companies/${m.companyId}`)), 'Acesso retirado')
                    }
                  >
                    Retirar
                  </button>
                ),
              },
            ]}
          />
          <div className="form-grid mt" style={{ alignItems: 'end' }}>
            <Field label="Dar acesso a (ou mudar perfil em)">
              <select value={add.companyId} onChange={(e) => setAdd({ companyId: e.target.value, profileId: '' })}>
                <option value="">— escolher empresa —</option>
                {realCompanies.map((c: any) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            {add.companyId && <Field label="Perfil">{profileSelect(add.profileId, (v) => setAdd({ ...add, profileId: v }))}</Field>}
            {add.companyId && (
              <button
                className="btn"
                onClick={() =>
                  run(async () => {
                    memberChanged(await put(`/platform/users/${u.id}/companies`, { companyId: add.companyId, profileId: add.profileId || undefined }));
                    setAdd({ companyId: '', profileId: '' });
                  }, 'Acesso guardado')
                }
              >
                Guardar acesso
              </button>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}
