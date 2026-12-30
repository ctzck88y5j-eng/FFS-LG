import { useState } from 'react';
import { PostalCodeField } from '../components/PostalCodeField';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { del, get, post, put, qs } from '../lib/api';
import { deliveryWeekday, DOC_NAMES, dmy, eur, n2, SEGMENTS, today, WEEK_DAYS } from '../lib/format';
import { Attachments, Proposals } from '../components/ClientFiles';
import { CustomerSites, useSites } from '../components/CustomerSites';
import { CustomerCredits } from '../components/CustomerCredits';
import { NifField } from '../components/NifField';
import { Badge, DataTable, Field, Loading, Modal, PageHead, ProductPicker, type ProductRef, Tabs, useAction, useForm } from '../components/ui';

import { CHANNELS, RefSelect, useSalesRefs } from './sales/common';
import { Customer360, CustomerHistory } from './sales/Customers';
import { ReceiptForm } from './Sales';

const blank = {
  code: '',
  name: '',
  taxId: '',
  country: 'PT',
  address: '',
  postalCode: '',
  city: '',
  email: '',
  phone: '',
  paymentTermsDays: '30',
  defaultDiscountPct: '0',
  creditLimit: '0',
  salespersonId: '',
  segment: '',
  subsegment: '',
  channel: '',
  groupId: '',
  priceListId: '',
  territoryId: '',
  visitDay: '',
  closingDay: '',
  deliveryDay: '',
  deliveryWindowStart: '',
  deliveryWindowEnd: '',
  deliveryWindow2Start: '',
  deliveryWindow2End: '',
  deliveryNotes: '',
  visitOrder: '',
  notes: '',
  active: true,
  contacts: [] as Array<{ role: string; name: string; phone?: string; email?: string; birthday?: string }>,
};

export function CustomerForm({ initial, onClose, onSaved }: { initial?: any; onClose: () => void; onSaved?: (c: any) => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const f = useForm({
    ...blank,
    ...(initial ?? {}),
    paymentTermsDays: String(initial?.paymentTermsDays ?? 30),
    visitOrder: initial?.visitOrder != null ? String(initial.visitOrder) : '',
    salespersonId: initial?.salespersonId ?? '',
    taxId: initial?.taxId === '999999990' ? '' : (initial?.taxId ?? ''),
  });
  const { salespeople, groups, priceLists, territories } = useSalesRefs();
  const contacts = f.values.contacts as typeof blank.contacts;
  const setContact = (i: number, k: string, v: string) =>
    f.set(
      'contacts',
      contacts.map((c, j) => (j === i ? { ...c, [k]: v } : c)),
    );
  const save = () =>
    run(async () => {
      const v = f.values;
      const body = {
        ...v,
        paymentTermsDays: Number(v.paymentTermsDays || 0),
        visitOrder: v.visitOrder ? Number(v.visitOrder) : null,
        salespersonId: v.salespersonId || null,
        groupId: v.groupId || null,
        priceListId: v.priceListId || null,
        territoryId: v.territoryId || null,
        code: v.code || undefined,
      };
      ['id', 'companyId', 'createdAt', 'updatedAt', 'creditBlocked', 'siteCount'].forEach((k) => delete (body as any)[k]);
      const c = initial?.id ? await put(`/customers/${initial.id}`, body) : await post('/customers', body);
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['customer', c.id] });
      onSaved?.(c);
      onClose();
    }, 'Cliente guardado');
  return (
    <Modal
      wide
      title={initial?.id ? `Editar ${initial.name}` : 'Novo cliente'}
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={busy || !f.values.name} onClick={save}>
          Guardar
        </button>
      }
    >
      <h3>Identificação</h3>
      <div className="form-grid">
        <NifField form={f} kind="customer" currentId={initial?.id} label="NIF (vazio = consumidor final)" />
        <Field label="Nome" className="span-2">
          <input autoFocus={!!initial?.id} {...f.bind('name')} />
        </Field>
        <Field label="Código (automático se vazio)">
          <input {...f.bind('code')} />
        </Field>
        <Field label="País">
          <input maxLength={2} {...f.bind('country')} />
        </Field>
        <Field label="Morada" className="span-2">
          <input {...f.bind('address')} />
        </Field>
        <PostalCodeField form={f} label="Código postal" />
        <Field label="Localidade">
          <input {...f.bind('city')} />
        </Field>
        <Field label="Email">
          <input type="email" {...f.bind('email')} />
        </Field>
        <Field label="Telefone">
          <input {...f.bind('phone')} />
        </Field>
      </div>
      <h3 className="mt">Condições comerciais</h3>
      <div className="form-grid">
        <Field label="Prazo de pagamento (dias)">
          <input type="number" min={0} {...f.bind('paymentTermsDays')} />
        </Field>
        <Field label="Desconto habitual %">
          <input inputMode="decimal" {...f.bind('defaultDiscountPct')} />
        </Field>
        <Field label="Limite de crédito €">
          <input inputMode="decimal" {...f.bind('creditLimit')} />
        </Field>
        <Field label="Vendedor (por omissão; cada estabelecimento pode ter o seu)">
          <select {...f.bind('salespersonId')}>
            <option value="">—</option>
            {salespeople.map((s: any) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Canal de venda">
          <select {...f.bind('channel')}>
            <option value="">—</option>
            {CHANNELS.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Grupo de clientes">
          <RefSelect items={groups} value={f.values.groupId} onChange={(v) => f.set('groupId', v)} />
        </Field>
        <Field label="Tabela de preços (vazio = a do grupo)">
          <RefSelect items={priceLists} value={f.values.priceListId} onChange={(v) => f.set('priceListId', v)} />
        </Field>
        <Field label="Território">
          <RefSelect items={territories} value={f.values.territoryId} onChange={(v) => f.set('territoryId', v)} />
        </Field>
        <Field label="Tipo de espaço">
          <select {...f.bind('segment')}>
            <option value="">—</option>
            {SEGMENTS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Field>
        <Field label="Subtipo">
          <input placeholder="Ex.: marisqueira, tasca" {...f.bind('subsegment')} />
        </Field>
        <Field label="Dia de visita">
          <select {...f.bind('visitDay')}>
            <option value="">—</option>
            {WEEK_DAYS.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </Field>
        <Field label="Ordem na rota">
          <input type="number" min={1} {...f.bind('visitOrder')} />
        </Field>
        <Field label="Dia de fecho (descanso semanal)">
          <select {...f.bind('closingDay')}>
            <option value="">—</option>
            {['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'].map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </Field>
      </div>
      <h3 className="mt">Entregas</h3>
      <div className="form-grid">
        <Field label="Dia ótimo de entrega">
          <select {...f.bind('deliveryDay')}>
            <option value="">
              {deliveryWeekday(f.values.visitDay, f.values.closingDay)
                ? `Automático · ${deliveryWeekday(f.values.visitDay, f.values.closingDay)}`
                : 'Automático (defina o dia de visita)'}
            </option>
            {WEEK_DAYS.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </Field>
        <Field label="1.ª janela horária">
          <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
            <input type="time" aria-label="Início da 1.ª janela" {...f.bind('deliveryWindowStart')} />
            <span className="muted">às</span>
            <input type="time" aria-label="Fim da 1.ª janela" {...f.bind('deliveryWindowEnd')} />
          </div>
        </Field>
        <Field label="2.ª janela horária (opcional)">
          <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
            <input type="time" aria-label="Início da 2.ª janela" {...f.bind('deliveryWindow2Start')} />
            <span className="muted">às</span>
            <input type="time" aria-label="Fim da 2.ª janela" {...f.bind('deliveryWindow2End')} />
          </div>
        </Field>
        <Field label="Instruções de entrega" className="span-2">
          <input placeholder="Ex.: descarga pela porta de serviço, ligar antes de chegar" {...f.bind('deliveryNotes')} />
        </Field>
      </div>
      <p className="muted small">
        Estes dados são usados no picking, no planeamento de transportes e nas restantes tarefas de entrega. Automático: dia a seguir à visita; se o cliente fecha nesse dia, passa
        para o dia seguinte.
      </p>
      <h3 className="mt">Contactos (dono e compradores)</h3>
      {contacts.map((c, i) => (
        <div className="form-grid" key={i} style={{ marginBottom: 8 }}>
          <Field label="Função">
            <select value={c.role} onChange={(e) => setContact(i, 'role', e.target.value)}>
              {['Dono', 'Comprador', 'Gerente', 'Chefe de sala', 'Contabilidade', 'Outro'].map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </Field>
          <Field label="Nome">
            <input value={c.name} onChange={(e) => setContact(i, 'name', e.target.value)} />
          </Field>
          <Field label="Telefone">
            <input value={c.phone ?? ''} onChange={(e) => setContact(i, 'phone', e.target.value)} />
          </Field>
          <Field label="Aniversário">
            <input type="date" value={c.birthday ?? ''} onChange={(e) => setContact(i, 'birthday', e.target.value)} />
          </Field>
          <div style={{ alignSelf: 'end' }}>
            <button
              className="btn danger small"
              onClick={() =>
                f.set(
                  'contacts',
                  contacts.filter((_, j) => j !== i),
                )
              }
            >
              Remover
            </button>
          </div>
        </div>
      ))}
      <button className="btn small" onClick={() => f.set('contacts', [...contacts, { role: contacts.length ? 'Comprador' : 'Dono', name: '' }])}>
        + Contacto
      </button>
      <Field label="Notas">
        <textarea {...f.bind('notes')} />
      </Field>
      <label className="field check mt">
        <input type="checkbox" {...f.check('active')} /> Ativo
      </label>
    </Modal>
  );
}

export function CustomerList() {
  const nav = useNavigate();
  // a pesquisa fica no endereço: ao voltar da ficha do cliente, a lista aparece como estava
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const setQ = (v: string) => setParams(v ? { q: v } : {}, { replace: true });
  const [all, setAll] = useState(false);
  const [edit, setEdit] = useState<any>(null);
  const { data } = useQuery({ queryKey: ['customers', q, all], queryFn: () => get('/customers' + qs({ q, all: all ? 1 : undefined })) });
  return (
    <>
      <PageHead title="Clientes" sub="Ficha comercial, conta corrente e histórico">
        <button className="btn primary" onClick={() => setEdit({})}>
          + Novo cliente
        </button>
      </PageHead>
      <div className="card row" style={{ marginBottom: 16 }}>
        <input
          className="grow"
          style={{ maxWidth: 400 }}
          placeholder="Pesquisar por nome, NIF, código, localidade ou estabelecimento"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <label className="field check">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Incluir inativos
        </label>
      </div>
      <div className="card flush">
        <DataTable
          rows={data}
          onRow={(c: any) => nav(`/clientes/${c.id}`)}
          columns={[
            { h: 'Código', r: (c: any) => c.code },
            { h: 'Nome', r: (c: any) => <strong>{c.name}</strong> },
            { h: 'NIF', r: (c: any) => (c.taxId === '999999990' ? <span className="muted">Consumidor final</span> : c.taxId) },
            { h: 'Localidade', r: (c: any) => c.city },
            { h: 'Tipo', r: (c: any) => c.segment },
            { h: 'Estab.', num: true, r: (c: any) => (c.siteCount ? c.siteCount : '') },
            { h: 'Visita', r: (c: any) => c.visitDay },
            { h: 'Estado', r: (c: any) => (c.active ? <Badge color="green" label="Ativo" /> : <Badge label="Inativo" />) },
          ]}
        />
      </div>
      {edit && <CustomerForm initial={edit.id ? edit : undefined} onClose={() => setEdit(null)} onSaved={(c) => nav(`/clientes/${c.id}`)} />}
    </>
  );
}

type Tab = '360' | 'historico' | 'resumo' | 'estabelecimentos' | 'conta' | 'abertos' | 'artigos' | 'visitas' | 'pendentes' | 'precos' | 'documentos' | 'propostas';

export function CustomerView() {
  const { id } = useParams();
  const [tab, setTab] = useState<Tab>('360');
  const [edit, setEdit] = useState(false);
  const { data: c } = useQuery({ queryKey: ['customer', id], queryFn: () => get(`/customers/${id}`) });
  const { data: st } = useQuery({ queryKey: ['statement', id], queryFn: () => get(`/documents/statement/${id}`) });
  const { data: sum } = useQuery({ queryKey: ['summary', id], queryFn: () => get(`/crm/customers/${id}/summary`) });
  const { data: salespeople = [] } = useQuery({ queryKey: ['salespeople'], queryFn: () => get('/salespeople') });
  const { data: custSites = [] } = useSites(id);
  if (!c) return <Loading />;
  const sp = salespeople.find((s: any) => s.id === c.salespersonId);
  const spOf = (sid: string | null) => salespeople.find((s: any) => s.id === sid)?.name ?? null;
  // vendedores por estabelecimento (só quando algum difere do vendedor do cliente)
  const siteSps = custSites
    .filter((x: any) => x.active !== false)
    .map((x: any) => ({ site: x.name, name: spOf(x.salespersonId ?? c.salespersonId) ?? '—', own: !!x.salespersonId && x.salespersonId !== c.salespersonId }));
  const last12 = (sum?.monthly ?? []).slice(-12).reduce((s: number, m: any) => s + Number(m.net), 0);
  return (
    <>
      <PageHead title={c.name} sub={`${c.code} · NIF ${c.taxId} · ${[c.address, c.postalCode, c.city].filter(Boolean).join(', ')}`}>
        <button className="btn" onClick={() => setEdit(true)}>
          Editar
        </button>
        <Link className="btn" to={`/vendas/novo?type=OR&customer=${c.id}`}>
          Orçamento
        </Link>
        <Link className="btn primary" to={`/vendas/novo?type=FT&customer=${c.id}`}>
          Faturar
        </Link>
      </PageHead>
      <div className="grid grid-kpi">
        <div className="card kpi">
          <div className="label">Saldo</div>
          <div className="value">{eur(st?.balance)}</div>
          <div className={`delta ${Number(st?.overdue) > 0 ? 'down' : ''}`}>{eur(st?.overdue)} vencido</div>
          {Number(st?.creditAvailable) > 0 && <div className="delta up">{eur(st.creditAvailable)} a crédito (recebido a mais)</div>}
        </div>
        <div className="card kpi">
          <div className="label">Vendas 12 meses</div>
          <div className="value">{eur(last12)}</div>
        </div>
        <div className="card kpi">
          <div className="label">Condições</div>
          <div className="value" style={{ fontSize: 16 }}>
            {c.paymentTermsDays} dias · {n2(c.defaultDiscountPct)}% desc.
          </div>
          {siteSps.some((x: any) => x.own) ? (
            <div className="delta" title={siteSps.map((x: any) => `${x.site}: ${x.name}`).join('\n')}>
              {(() => {
                const names = [...new Set(siteSps.map((x: any) => x.name))];
                return names.length > 2 ? `${names.length} vendedores, um por estabelecimento` : `Vendedores: ${names.join(', ')}`;
              })()}
            </div>
          ) : (
            <div className="delta">Vendedor: {sp?.name ?? '—'}</div>
          )}
        </div>
        <div className="card kpi">
          <div className="label">Visita</div>
          <div className="value" style={{ fontSize: 16 }}>
            {c.visitDay || '—'}
            {c.visitOrder ? ` · ${c.visitOrder}.º` : ''}
          </div>
          {c.closingDay && <div className="delta">Fecha: {c.closingDay}</div>}
          {(c.deliveryDay || deliveryWeekday(c.visitDay, c.closingDay)) && (
            <div className="delta">
              Entrega: {c.deliveryDay || deliveryWeekday(c.visitDay, c.closingDay)}
              {[
                c.deliveryWindowStart || c.deliveryWindowEnd ? `${c.deliveryWindowStart}–${c.deliveryWindowEnd}` : '',
                c.deliveryWindow2Start || c.deliveryWindow2End ? `${c.deliveryWindow2Start}–${c.deliveryWindow2End}` : '',
              ]
                .filter(Boolean)
                .map((w) => ` · ${w}`)
                .join('')}
            </div>
          )}
          <div className="delta">{[c.segment, c.subsegment].filter(Boolean).join(' · ')}</div>
        </div>
      </div>
      <div className="mt">
        <Tabs<Tab>
          value={tab}
          onChange={setTab}
          tabs={[
            ['360', '360°'],
            ['resumo', 'Resumo'],
            ['historico', 'Histórico comercial'],
            ['estabelecimentos', '🏪 Estabelecimentos'],
            ['conta', 'Conta corrente'],
            ['abertos', 'Documentos em aberto'],
            ['artigos', 'Artigos comprados'],
            ['visitas', 'Visitas'],
            ['pendentes', 'Pendentes'],
            ['precos', 'Preços especiais'],
            ['documentos', '📁 Documentos'],
            ['propostas', '📁 Propostas'],
          ]}
        />
      </div>
      {tab === '360' && <Customer360 id={c.id} />}
      {tab === 'historico' && <CustomerHistory id={c.id} />}
      {tab === 'resumo' && (
        <div className="grid grid-2">
          <div className="card">
            <h2>Contactos</h2>
            {(c.contacts ?? []).length === 0 && <p className="muted">Sem contactos registados.</p>}
            {(c.contacts ?? []).map((p: any, i: number) => (
              <div key={i} style={{ marginBottom: 8 }}>
                <Badge color="blue" label={p.role} /> <strong>{p.name}</strong> {p.phone && <a href={`tel:${p.phone}`}>{p.phone}</a>}
                {p.birthday && <span className="muted small"> · aniversário {dmy(p.birthday).slice(0, 5)}</span>}
              </div>
            ))}
            <div className="muted small mt">
              {c.email} {c.phone}
            </div>
            {c.notes && <p>{c.notes}</p>}
          </div>
          <div className="card flush">
            <h2>Vendas por mês (24 meses)</h2>
            <DataTable
              rows={[...(sum?.monthly ?? [])].reverse()}
              columns={[
                { h: 'Mês', r: (m: any) => m.month },
                { h: 'Vendas s/ IVA', num: true, r: (m: any) => eur(m.net) },
              ]}
            />
          </div>
        </div>
      )}
      {tab === 'abertos' && <OpenDocuments customerId={c.id} />}
      {tab === 'conta' && <CustomerCredits customerId={c.id} />}
      {tab === 'conta' && (
        <div className="card flush mt">
          <DataTable
            rows={st?.movements}
            columns={[
              { h: 'Data', r: (m: any) => dmy(m.date) },
              {
                h: 'Documento',
                r: (m: any) => (['RC', 'CR', 'CS', 'DV'].includes(m.type) ? m.fullNumber : <Link to={`/vendas/documentos/${m.id}`}>{m.fullNumber}</Link>),
              },
              {
                h: 'Tipo',
                r: (m: any) =>
                  (({ RC: 'Recibo', CR: 'Crédito do cliente', CS: 'Compensação de crédito', DV: 'Devolução ao cliente' }) as Record<string, string>)[m.type] ?? DOC_NAMES[m.type],
              },
              {
                h: 'Vencimento',
                r: (m: any) => (m.dueDate ? <span style={{ color: m.dueDate < today() && Number(m.openAmount) > 0 ? 'var(--red)' : undefined }}>{dmy(m.dueDate)}</span> : ''),
              },
              { h: 'Débito', num: true, r: (m: any) => (Number(m.debit) ? eur(m.debit) : '') },
              { h: 'Crédito', num: true, r: (m: any) => (Number(m.credit) ? eur(m.credit) : '') },
              { h: 'Pendente', num: true, r: (m: any) => (m.openAmount && Number(m.openAmount) ? eur(m.openAmount) : '') },
              { h: 'Saldo', num: true, r: (m: any) => eur(m.balance) },
            ]}
          />
        </div>
      )}
      {tab === 'artigos' && (
        <div className="card flush">
          <DataTable
            rows={sum?.products}
            columns={[
              { h: 'Código', r: (p: any) => p.code },
              { h: 'Artigo', r: (p: any) => p.description },
              { h: 'Faturas', num: true, r: (p: any) => p.invoices },
              { h: 'Última compra', r: (p: any) => dmy(p.last_date) },
              { h: 'Último preço', num: true, r: (p: any) => eur(p.last_price) },
              { h: 'Último desc.', num: true, r: (p: any) => (Number(p.last_discount) ? `${n2(p.last_discount)}%` : '') },
            ]}
          />
        </div>
      )}
      {tab === 'estabelecimentos' && <CustomerSites customer={c} />}
      {tab === 'visitas' && <CustomerVisits customerId={c.id} />}
      {tab === 'pendentes' && <TaskList customerId={c.id} />}
      {tab === 'precos' && <CustomerPrices customerId={c.id} />}
      {tab === 'documentos' && (
        <Attachments
          owner={{ customerId: c.id }}
          folder="documentos"
          title="Documentos do cliente"
          hint="Certidão do registo comercial, contratos, licenças, declarações… Com data de validade, o documento fica a vermelho quando caduca."
        />
      )}
      {tab === 'propostas' && <Proposals owner={{ customerId: c.id }} />}
      {edit && <CustomerForm initial={c} onClose={() => setEdit(false)} />}
    </>
  );
}

function CustomerVisits({ customerId }: { customerId: string }) {
  const qc = useQueryClient();
  const { run } = useAction();
  const { data } = useQuery({ queryKey: ['visits', customerId], queryFn: () => get('/crm/visits' + qs({ customerId })) });
  const f = useForm({ date: today(), ordered: true, reason: '', notes: '', siteId: '' });
  const { data: sites = [] } = useSites(customerId);
  return (
    <div className="grid grid-2">
      <div className="card">
        <h2>Registar visita</h2>
        <div className="form-grid">
          {sites.length > 0 && (
            <Field label="Estabelecimento" className="span-2">
              <select {...f.bind('siteId')}>
                <option value="">— cliente (sede) —</option>
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} · {s.name} {s.city ? `(${s.city})` : ''}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Data">
            <input type="date" {...f.bind('date')} />
          </Field>
          <label className="field check">
            <input type="checkbox" {...f.check('ordered')} /> Fez encomenda
          </label>
          {!f.values.ordered && (
            <Field label="Motivo">
              <select {...f.bind('reason')}>
                <option value="">—</option>
                {['Tem stock', 'Dono ausente', 'Fechado', 'Preço', 'Comprou à concorrência', 'Outro'].map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Nota" className="span-2">
            <input {...f.bind('notes')} />
          </Field>
        </div>
        <button
          className="btn primary mt"
          onClick={() =>
            run(async () => {
              await post('/crm/visits', { ...f.values, siteId: f.values.siteId || null, customerId });
              qc.invalidateQueries({ queryKey: ['visits'] });
            }, 'Visita registada')
          }
        >
          Guardar visita
        </button>
      </div>
      <div className="card flush">
        <DataTable
          rows={data}
          columns={[
            { h: 'Data', r: (v: any) => dmy(v.date) },
            ...(sites.length ? [{ h: 'Estabelecimento', r: (v: any) => v.siteName ?? '' }] : []),
            { h: 'Resultado', r: (v: any) => (v.ordered ? <Badge color="green" label="Encomendou" /> : <Badge color="orange" label={v.reason || 'Sem encomenda'} />) },
            { h: 'Nota', r: (v: any) => v.notes },
            {
              h: '',
              r: (v: any) => (
                <button
                  className="btn icon danger"
                  aria-label="Apagar"
                  onClick={() =>
                    run(async () => {
                      await del(`/crm/visits/${v.id}`);
                      qc.invalidateQueries({ queryKey: ['visits'] });
                    })
                  }
                >
                  ✕
                </button>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
}

export function TaskList({ customerId, leadId, showWho }: { customerId?: string; leadId?: string; showWho?: boolean }) {
  const qc = useQueryClient();
  const { run } = useAction();
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const { data } = useQuery({ queryKey: ['tasks', customerId, leadId], queryFn: () => get('/crm/tasks' + qs({ customerId, leadId })) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['tasks'] });
  return (
    <div className="card flush">
      {(customerId || leadId) && (
        <div className="row" style={{ padding: 12 }}>
          <input className="grow" placeholder="Novo pendente…" value={title} onChange={(e) => setTitle(e.target.value)} />
          <input type="date" style={{ width: 160 }} value={due} onChange={(e) => setDue(e.target.value)} />
          <button
            className="btn primary"
            disabled={!title}
            onClick={() =>
              run(async () => {
                await post('/crm/tasks', { title, dueDate: due || null, customerId, leadId });
                setTitle('');
                setDue('');
                refresh();
              })
            }
          >
            Adicionar
          </button>
        </div>
      )}
      <DataTable
        rows={data}
        empty="Sem pendentes."
        columns={[
          {
            h: '',
            w: 40,
            r: (t: any) => (
              <input
                type="checkbox"
                aria-label="Concluído"
                checked={t.done}
                onChange={(e) =>
                  run(async () => {
                    await put(`/crm/tasks/${t.id}`, { title: t.title, done: e.target.checked });
                    refresh();
                  })
                }
              />
            ),
          },
          { h: 'Pendente', r: (t: any) => <span style={{ textDecoration: t.done ? 'line-through' : undefined }}>{t.title}</span> },
          ...(showWho ? [{ h: 'Cliente / prospeto', r: (t: any) => (t.customerId ? <Link to={`/clientes/${t.customerId}`}>{t.customerName}</Link> : t.leadName) }] : []),
          { h: 'Prazo', r: (t: any) => (t.dueDate ? <span style={{ color: !t.done && t.dueDate < today() ? 'var(--red)' : undefined }}>{dmy(t.dueDate)}</span> : '') },
          {
            h: '',
            r: (t: any) => (
              <button
                className="btn icon danger"
                aria-label="Apagar"
                onClick={() =>
                  run(async () => {
                    await del(`/crm/tasks/${t.id}`);
                    refresh();
                  })
                }
              >
                ✕
              </button>
            ),
          },
        ]}
      />
    </div>
  );
}

function CustomerPrices({ customerId }: { customerId: string }) {
  const qc = useQueryClient();
  const { run } = useAction();
  const [product, setProduct] = useState<ProductRef | null>(null);
  const [price, setPrice] = useState('');
  const [disc, setDisc] = useState('0');
  const [mode, setMode] = useState<'PRICE' | 'DISCOUNT'>('PRICE');
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(`${today().slice(0, 4)}-12-31`);
  const { data } = useQuery({ queryKey: ['cprices', customerId], queryFn: () => get(`/customers/${customerId}/prices`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['cprices', customerId] });
  return (
    <div className="card flush">
      <div className="form-grid cols-4" style={{ padding: 12 }}>
        <Field label="Artigo" className="span-2">
          <ProductPicker
            value={product}
            onChange={(p) => {
              setProduct(p);
              if (p) setPrice(String(Number(p.price)));
            }}
            placeholder="Artigo"
          />
        </Field>
        <Field label="Condição">
          <select value={mode} onChange={(e) => setMode(e.target.value as 'PRICE' | 'DISCOUNT')}>
            <option value="PRICE">Preço fixo</option>
            <option value="DISCOUNT">Desc. 1 sobre o preço normal</option>
          </select>
        </Field>
        {mode === 'PRICE' ? (
          <Field label="Preço s/ IVA">
            <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value.replace(',', '.'))} />
          </Field>
        ) : (
          <Field label="PVP do artigo">
            <input readOnly disabled value={product ? eur(product.price) : ''} />
          </Field>
        )}
        <Field label={mode === 'PRICE' ? 'Desconto % (opcional)' : 'Desc. 1 %'}>
          <input inputMode="decimal" value={disc} onChange={(e) => setDisc(e.target.value.replace(',', '.'))} />
        </Field>
        <Field label="Válido de">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Até">
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label="Preço líquido">
          <input readOnly disabled value={product ? eur((mode === 'PRICE' ? Number(price) || 0 : Number(product.price)) * (1 - (Number(disc) || 0) / 100)) : ''} />
        </Field>
        <div className="span-full" style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            className="btn primary"
            disabled={!product || (mode === 'PRICE' ? !price : !(Number(disc) > 0))}
            onClick={() =>
              run(async () => {
                await post(`/customers/${customerId}/prices`, {
                  productId: product!.id,
                  mode,
                  price: mode === 'PRICE' ? price : undefined,
                  discountPct: disc || '0',
                  startDate: from,
                  endDate: to || null,
                });
                setProduct(null);
                refresh();
              }, 'Preço guardado')
            }
          >
            Guardar condição
          </button>
        </div>
      </div>
      <DataTable
        rows={data}
        empty="Sem preços especiais: aplica-se o preço do artigo com o desconto habitual do cliente."
        columns={[
          { h: 'Código', r: (p: any) => p.code },
          { h: 'Artigo', r: (p: any) => p.description },
          { h: 'Preço base', num: true, r: (p: any) => eur(p.basePrice) },
          { h: 'Tipo', r: (p: any) => (p.mode === 'DISCOUNT' ? 'Desc. 1' : 'Preço fixo') },
          { h: 'Preço especial', num: true, r: (p: any) => (p.mode === 'DISCOUNT' ? '—' : <strong>{eur(p.price)}</strong>) },
          { h: 'Desc.', num: true, r: (p: any) => `${n2(p.discountPct)}%` },
          {
            h: 'Validade',
            r: (p: any) =>
              p.endDate ? (
                <span style={{ color: p.endDate < today() ? '#b42318' : undefined }}>
                  {dmy(p.startDate)} – {dmy(p.endDate)}
                  {p.endDate < today() ? ' (terminou)' : ''}
                </span>
              ) : (
                'Sem validade'
              ),
          },
          {
            h: '',
            r: (p: any) => (
              <button
                className="btn icon danger"
                aria-label="Remover"
                onClick={() =>
                  run(async () => {
                    await del(`/customers/${customerId}/prices/${p.id}`);
                    refresh();
                  })
                }
              >
                ✕
              </button>
            ),
          },
        ]}
      />
    </div>
  );
}

/** Documentos em aberto do cliente: escolhem-se um ou mais e emite-se o recibo só desses */
function OpenDocuments({ customerId }: { customerId: string }) {
  const { data: docs } = useQuery<any[]>({ queryKey: ['open', customerId], queryFn: () => get(`/receipts/open/${customerId}`) });
  const [sel, setSel] = useState<string[]>([]);
  const [receipt, setReceipt] = useState(false);
  if (!docs) return <Loading />;
  const open = docs.filter((d) => Number(d.openAmount) !== 0);
  const signed = (d: any) => (d.documentType === 'NC' ? -Math.abs(Number(d.openAmount)) : Number(d.openAmount));
  const total = open.filter((d) => sel.includes(d.id)).reduce((t, d) => t + signed(d), 0);
  const todayIso = today();
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const all = open.length > 0 && sel.length === open.length;
  return (
    <div className="card flush mt">
      <div className="row" style={{ padding: 12, justifyContent: 'space-between' }}>
        <span className="muted">
          {open.length} documento(s) em aberto · total {eur(open.reduce((t, d) => t + signed(d), 0))}
          {sel.length > 0 && (
            <>
              {' '}
              ·{' '}
              <strong>
                selecionado(s) {sel.length}: {eur(total)}
              </strong>
            </>
          )}
        </span>
        <span className="row">
          <button className="btn" disabled={!open.length} onClick={() => setSel(all ? [] : open.map((d) => d.id))}>
            {all ? 'Limpar seleção' : 'Selecionar todos'}
          </button>
          <button className="btn primary" disabled={!sel.length || total <= 0} onClick={() => setReceipt(true)}>
            Emitir recibo{sel.length ? ` de ${eur(total)}` : ''}
          </button>
        </span>
      </div>
      <DataTable
        rows={open}
        empty="Sem documentos em aberto"
        onRow={(d: any) => toggle(d.id)}
        columns={[
          {
            h: '',
            w: 36,
            r: (d: any) => (
              <input type="checkbox" aria-label={`Selecionar ${d.fullNumber}`} checked={sel.includes(d.id)} onChange={() => toggle(d.id)} onClick={(e) => e.stopPropagation()} />
            ),
          },
          {
            h: 'Documento',
            r: (d: any) => (
              <Link to={`/vendas/documentos/${d.id}`} onClick={(e) => e.stopPropagation()}>
                {d.fullNumber}
              </Link>
            ),
          },
          { h: 'Tipo', r: (d: any) => DOC_NAMES[d.documentType] ?? d.documentType },
          { h: 'Data', r: (d: any) => dmy(d.date) },
          {
            h: 'Vencimento',
            r: (d: any) =>
              d.dueDate ? (
                <span style={d.dueDate < todayIso ? { color: 'var(--red)', fontWeight: 600 } : undefined}>
                  {dmy(d.dueDate)}
                  {d.dueDate < todayIso ? ' · vencido' : ''}
                </span>
              ) : (
                '—'
              ),
          },
          { h: 'Total', r: (d: any) => eur(d.grossTotal), num: true },
          { h: 'Em aberto', r: (d: any) => <strong>{eur(signed(d))}</strong>, num: true },
        ]}
      />
      {receipt && (
        <ReceiptForm
          initialCustomer={customerId}
          initialDocs={sel}
          onClose={() => {
            setReceipt(false);
            setSel([]);
          }}
        />
      )}
    </div>
  );
}
