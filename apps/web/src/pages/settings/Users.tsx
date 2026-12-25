import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, DataTable, Field, Modal, useAction } from '../../components/ui';
import { InviteLink } from '../Invite';

const ROLES: Record<string, string> = { ADMIN: 'Administrador', MANAGER: 'Gestor', USER: 'Utilizador' };
const LEVEL_COLORS = ['', 'gray', 'blue', 'green'];
const isSalesJob = (t: string) => /vend|comercial|televend|promotor/i.test(t || '');

function useProfiles() {
  const { data: profiles = [] } = useQuery({ queryKey: ['profiles'], queryFn: () => get('/profiles') });
  const { data: meta } = useQuery({ queryKey: ['profiles-meta'], queryFn: () => get('/profiles/meta'), staleTime: Infinity });
  return { profiles, meta };
}

export function UsersTab() {
  const qc = useQueryClient();
  const { can, user, company } = useAuth();
  const { run, busy } = useAction();
  const { data } = useQuery({ queryKey: ['members'], queryFn: () => get('/company/members') });
  const { data: invites = [] } = useQuery({ queryKey: ['invites'], queryFn: () => get<any[]>('/company/invites'), enabled: can('ADMIN') });
  const [sent, setSent] = useState<any>(null);
  const { data: salespeople = [] } = useQuery({ queryKey: ['salespeople'], queryFn: () => get('/salespeople') });
  const { profiles, meta } = useProfiles();
  const [edit, setEdit] = useState<any>(null);
  const profileName = (m: any) => profiles.find((p: any) => p.id === m.profileId)?.name ?? ROLES[m.role];
  const chosen = edit && profiles.find((p: any) => p.id === edit.profileId);
  const needsSalesperson = edit && (isSalesJob(edit.jobTitle) || chosen?.permissions?.rights?.portfolio);
  const fresh = () => {
    const def = profiles.find((p: any) => p.systemKey === 'vendedor') ?? profiles[0];
    setEdit({ email: '', name: '', password: '', profileId: def?.id ?? '', jobTitle: '', salespersonId: '', invite: true });
  };
  const save = () =>
    run(async () => {
      const body = { profileId: edit.profileId || null, jobTitle: edit.jobTitle ?? '', salespersonId: needsSalesperson ? edit.salespersonId || null : null };
      if (edit.userId) await put(`/company/members/${edit.userId}`, body);
      else if (edit.invite) {
        const r = await post('/company/invites', { email: edit.email, name: edit.name || undefined, ...body });
        setSent(r);
        qc.invalidateQueries({ queryKey: ['invites'] });
      } else await post('/company/members', { email: edit.email, name: edit.name || undefined, password: edit.password || undefined, ...body });
      qc.invalidateQueries({ queryKey: ['members'] });
      qc.invalidateQueries({ queryKey: ['profiles'] });
      qc.invalidateQueries({ queryKey: ['profile-me'] });
      setEdit(null);
    }, 'Utilizador guardado');
  return (
    <>
      <p className="muted">
        Cada utilizador tem uma <b>função</b> (o que faz na empresa) e um <b>perfil de acesso</b> (o que pode ver e fazer). Os perfis definem-se no separador «Perfis e permissões».
      </p>
      <div className="card flush">
        <div className="row" style={{ padding: 12 }}>
          {can('ADMIN') && (
            <button className="btn primary" onClick={fresh}>
              + Convidar utilizador
            </button>
          )}
        </div>
        <DataTable
          rows={data}
          onRow={can('ADMIN') ? (m: any) => setEdit({ ...m, profileId: m.profileId ?? '', jobTitle: m.jobTitle ?? '', salespersonId: m.salespersonId ?? '' }) : undefined}
          columns={[
            { h: 'Nome', r: (m: any) => m.name },
            { h: 'Email', r: (m: any) => m.email },
            { h: 'Função', r: (m: any) => m.jobTitle || <span className="muted">—</span> },
            { h: 'Perfil de acesso', r: (m: any) => <Badge color={m.profileId ? 'blue' : 'gray'} label={profileName(m)} /> },
            { h: 'Ficha de vendedor', r: (m: any) => salespeople.find((s: any) => s.id === m.salespersonId)?.name ?? '' },
          ]}
        />
      </div>
      {can('ADMIN') && invites.length > 0 && (
        <div className="card flush mt">
          <h2 style={{ padding: '12px 12px 0' }}>Convites pendentes</h2>
          <DataTable
            rows={invites}
            noExport
            columns={[
              { h: 'Email', r: (i: any) => i.email },
              { h: 'Nome', r: (i: any) => i.name || <span className="muted">—</span> },
              { h: 'Função', r: (i: any) => i.jobTitle || <span className="muted">—</span> },
              { h: 'Válido até', r: (i: any) => new Date(i.expiresAt).toLocaleDateString('pt-PT') },
              {
                h: '',
                r: (i: any) => (
                  <button
                    className="btn small"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (confirm(`Anular o convite de ${i.email}?`))
                        run(async () => {
                          await del(`/company/invites/${i.id}`);
                          qc.invalidateQueries({ queryKey: ['invites'] });
                        }, 'Convite anulado');
                    }}
                  >
                    Anular
                  </button>
                ),
              },
            ]}
          />
          <p className="muted small" style={{ padding: '0 12px 12px' }}>
            Se a pessoa perdeu a ligação, convide de novo o mesmo email: o convite anterior deixa de valer.
          </p>
        </div>
      )}
      {sent && (
        <Modal title="Convite criado" onClose={() => setSent(null)}>
          <InviteLink path={sent.path} email={sent.email} company={company?.name} />
        </Modal>
      )}
      {edit && (
        <Modal
          title={edit.userId ? edit.name : 'Convidar utilizador'}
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
              <button className="btn primary" disabled={busy || !edit.profileId} onClick={save}>
                {!edit.userId && edit.invite ? 'Criar convite' : 'Guardar'}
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
                <Field label="Forma de entrada">
                  <select value={edit.invite ? 'i' : 'p'} onChange={(e) => setEdit({ ...edit, invite: e.target.value === 'i' })}>
                    <option value="i">Convite por ligação (a pessoa cria a palavra-passe)</option>
                    <option value="p">Definir já a palavra-passe</option>
                  </select>
                </Field>
                {!edit.invite && (
                  <Field label="Palavra-passe (utilizador novo, mín. 8)">
                    <input type="password" autoComplete="new-password" value={edit.password} onChange={(e) => setEdit({ ...edit, password: e.target.value })} />
                  </Field>
                )}
              </>
            )}
            <Field label="Função">
              <input
                list="job-titles"
                maxLength={60}
                placeholder="Ex.: Vendedor, Fiel de armazém…"
                value={edit.jobTitle}
                onChange={(e) => setEdit({ ...edit, jobTitle: e.target.value })}
              />
              <datalist id="job-titles">
                {(meta?.jobTitles ?? []).map((t: string) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </Field>
            <Field label="Perfil de acesso">
              <select value={edit.profileId} onChange={(e) => setEdit({ ...edit, profileId: e.target.value })}>
                <option value="">— escolher —</option>
                {profiles.map((p: any) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            {needsSalesperson && (
              <Field label="Ficha de vendedor (comissões e carteira)">
                <select value={edit.salespersonId} onChange={(e) => setEdit({ ...edit, salespersonId: e.target.value })}>
                  <option value="">—</option>
                  {salespeople.map((s: any) => (
                    <option key={s.id} value={s.id}>
                      {s.code} · {s.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </div>
          {chosen && meta && <PermSummary p={chosen} meta={meta} />}
          {chosen?.permissions?.rights?.portfolio && !edit.salespersonId && (
            <div className="alert">Este perfil só vende à carteira do vendedor: associe a ficha de vendedor, senão o utilizador não poderá emitir vendas.</div>
          )}
        </Modal>
      )}
    </>
  );
}

function PermSummary({ p, meta }: { p: any; meta: any }) {
  const r = p.permissions?.rights ?? {};
  return (
    <div className="perm-summary">
      {p.description && <p className="muted">{p.description}</p>}
      <div className="perm-chips">
        {Object.entries(meta.modules).map(([k, label]: any) => {
          const lv = p.permissions?.modules?.[k] ?? 0;
          return lv ? <Badge key={k} color={LEVEL_COLORS[lv]} label={`${label}: ${meta.levels[lv]}`} /> : null;
        })}
      </div>
      <p className="muted small">
        Desconto máx. {r.discountMax ?? 0}% · {r.prices ? 'altera preços' : 'não altera preços'} · {r.costs ? 'vê custos e margens' : 'sem custos/margens'} ·{' '}
        {r.portfolio ? 'só a sua carteira' : 'todos os clientes'} · {r.export ? 'exporta' : 'não exporta'}
      </p>
    </div>
  );
}

export function ProfilesTab() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { profiles, meta } = useProfiles();
  const [edit, setEdit] = useState<any>(null);
  if (!meta) return null;
  const mods = Object.entries(meta.modules as Record<string, string>);
  const open = (p: any, copy = false) =>
    setEdit({
      id: copy ? undefined : p.id,
      systemKey: copy ? null : p.systemKey,
      name: copy ? `${p.name} (cópia)` : p.name,
      description: p.description ?? '',
      baseRole: p.baseRole,
      permissions: JSON.parse(JSON.stringify(p.permissions)),
    });
  const setLevel = (k: string, v: number) => setEdit({ ...edit, permissions: { ...edit.permissions, modules: { ...edit.permissions.modules, [k]: v } } });
  const setRight = (k: string, v: any) => setEdit({ ...edit, permissions: { ...edit.permissions, rights: { ...edit.permissions.rights, [k]: v } } });
  const save = () =>
    run(async () => {
      const body = { name: edit.name, description: edit.description, baseRole: edit.baseRole, permissions: edit.permissions };
      if (edit.id) await put(`/profiles/${edit.id}`, body);
      else await post('/profiles', body);
      qc.invalidateQueries({ queryKey: ['profiles'] });
      qc.invalidateQueries({ queryKey: ['profile-me'] });
      qc.invalidateQueries({ queryKey: ['members'] });
      setEdit(null);
    }, 'Perfil guardado');
  return (
    <>
      <p className="muted">
        Acesso por perfis (como nos ERP de referência): cada perfil define, módulo a módulo, o nível — <b>Consultar</b>, <b>Criar e alterar</b> ou <b>Total</b> (inclui anular e
        apagar) — e os direitos comerciais: desconto máximo, alteração de preços, ver custos e margens, vender só à sua carteira e exportar. O servidor recusa o que o perfil não
        permite.
      </p>
      <div className="card flush">
        <div className="row" style={{ padding: 12 }}>
          {can('ADMIN') && (
            <button
              className="btn primary"
              onClick={() =>
                open(
                  { name: 'Novo perfil', description: '', baseRole: 'USER', permissions: { modules: Object.fromEntries(mods.map(([k]) => [k, 1])), rights: { discountMax: 0 } } },
                  true,
                )
              }
            >
              + Novo perfil
            </button>
          )}
        </div>
        <div className="perm-matrix-wrap">
          <table className="perm-matrix">
            <thead>
              <tr>
                <th>Perfil</th>
                {mods.map(([k, l]) => (
                  <th key={k} title={l}>
                    {l
                      .split(' (')[0]
                      .replace(' e fornecedores', '')
                      .replace(' e estabelecimentos', '')
                      .replace(' e artigos', '')
                      .replace(' e relatórios', '')
                      .replace(' e ferramentas', '')}
                  </th>
                ))}
                <th>Desc. máx.</th>
                <th>Utiliz.</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {profiles.map((p: any) => (
                <tr key={p.id}>
                  <td>
                    <b>{p.name}</b>
                    {p.description && <div className="muted small">{p.description}</div>}
                  </td>
                  {mods.map(([k]) => {
                    const lv = p.permissions?.modules?.[k] ?? 0;
                    return (
                      <td key={k} className={`lv lv${lv}`} title={meta.levels[lv]}>
                        {['—', 'C', 'C/A', 'T'][lv]}
                      </td>
                    );
                  })}
                  <td className="num">{p.permissions?.rights?.discountMax ?? 0}%</td>
                  <td className="num">{p.users ?? 0}</td>
                  <td className="nowrap">
                    {can('ADMIN') && (
                      <>
                        <button className="btn sm" onClick={() => open(p)}>
                          Editar
                        </button>{' '}
                        <button className="btn sm" title="Duplicar" onClick={() => open(p, true)}>
                          ⧉
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small" style={{ padding: '0 12px 12px' }}>
          — sem acesso · C consultar · C/A criar e alterar · T total (anular e apagar)
        </p>
      </div>
      {edit && (
        <Modal
          title={edit.id ? `Perfil: ${edit.name}` : 'Novo perfil'}
          onClose={() => setEdit(null)}
          footer={
            <>
              {edit.id && edit.systemKey !== 'admin' && (
                <button
                  className="btn danger"
                  onClick={() =>
                    confirm('Apagar este perfil?') &&
                    run(async () => {
                      await del(`/profiles/${edit.id}`);
                      qc.invalidateQueries({ queryKey: ['profiles'] });
                      setEdit(null);
                    }, 'Perfil apagado')
                  }
                >
                  Apagar
                </button>
              )}
              <button className="btn primary" disabled={busy || edit.name.trim().length < 2} onClick={save}>
                Guardar
              </button>
            </>
          }
        >
          <div className="form-grid">
            <Field label="Nome">
              <input value={edit.name} maxLength={60} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label="Base de segurança">
              <select value={edit.baseRole} onChange={(e) => setEdit({ ...edit, baseRole: e.target.value })}>
                {Object.entries(ROLES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Descrição">
              <input value={edit.description} maxLength={200} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
            </Field>
          </div>
          <h4>Acesso por módulo</h4>
          <div className="perm-edit">
            {mods.map(([k, l]) => (
              <label key={k}>
                <span>
                  <b>{l.split(' (')[0]}</b>
                  {l.includes(' (') && <span className="muted small"> ({l.split(' (')[1]}</span>}
                </span>
                <select className="an-sel" value={edit.permissions.modules?.[k] ?? 0} onChange={(e) => setLevel(k, Number(e.target.value))}>
                  {meta.levels.map((lv: string, i: number) => (
                    <option key={i} value={i}>
                      {lv}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <h4>Direitos comerciais e de dados</h4>
          <div className="perm-rights">
            {Object.entries(meta.rights as Record<string, string>).map(([k, l]) =>
              k === 'discountMax' ? (
                <label key={k}>
                  {l}{' '}
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={0.5}
                    style={{ width: 80 }}
                    value={edit.permissions.rights?.discountMax ?? 0}
                    onChange={(e) => setRight('discountMax', Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                  />{' '}
                  %
                </label>
              ) : (
                <label key={k} className="check">
                  <input type="checkbox" checked={!!edit.permissions.rights?.[k]} onChange={(e) => setRight(k, e.target.checked)} /> {l}
                </label>
              ),
            )}
          </div>
          <p className="muted small">O desconto máximo aplica-se ao desconto efetivo da linha (Desc. 1 e Desc. 2 combinados); o desconto contratado do cliente é sempre aceite.</p>
        </Modal>
      )}
    </>
  );
}
