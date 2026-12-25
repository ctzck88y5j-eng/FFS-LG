import { useState } from 'react';
import { PostalCodeField } from './PostalCodeField';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, post, put } from '../lib/api';
import { deliveryWeekday, dmy, eur, SEGMENTS, WEEK_DAYS } from '../lib/format';
import { Badge, DataTable, Field, Modal, useAction, useForm } from './ui';

export type Site = {
  id: string;
  customerId: string;
  code: string;
  name: string;
  type: string;
  subtype: string;
  address: string;
  postalCode: string;
  city: string;
  country: string;
  phone: string;
  email: string;
  salespersonId: string | null;
  salespersonName?: string | null;
  visitDay: string;
  closingDay?: string;
  deliveryDay?: string;
  deliveryWindowStart?: string;
  deliveryWindowEnd?: string;
  deliveryWindow2Start?: string;
  deliveryWindow2End?: string;
  visitOrder: number | null;
  deliveryNotes: string;
  isDefault: boolean;
  active: boolean;
  contacts: Array<{ role: string; name: string; phone?: string; email?: string }>;
  sales12m?: string;
  lastDoc?: string | null;
};

/** Estabelecimentos ativos de um cliente (para os documentos e visitas). */
export function useSites(customerId?: string | null) {
  return useQuery<Site[]>({
    queryKey: ['sites', customerId],
    queryFn: () => get(`/customers/${customerId}/sites?active=1`),
    enabled: !!customerId,
  });
}

export const siteAddress = (s?: Partial<Site> | null) => (s ? [s.address, [s.postalCode, s.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '');

const blank = {
  code: '',
  name: '',
  type: '',
  subtype: '',
  address: '',
  postalCode: '',
  city: '',
  country: 'PT',
  phone: '',
  email: '',
  salespersonId: '',
  visitDay: '',
  closingDay: '',
  deliveryDay: '',
  deliveryWindowStart: '',
  deliveryWindowEnd: '',
  deliveryWindow2Start: '',
  deliveryWindow2End: '',
  visitOrder: '',
  deliveryNotes: '',
  isDefault: false,
  active: true,
  contacts: [] as Site['contacts'],
};

function SiteForm({ customer, initial, onClose }: { customer: any; initial?: Site; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data: salespeople = [] } = useQuery({ queryKey: ['salespeople'], queryFn: () => get('/salespeople') });
  const f = useForm({
    ...blank,
    // um novo estabelecimento parte dos dados do cliente
    ...(initial ? {} : { address: customer.address, postalCode: customer.postalCode, city: customer.city, type: customer.segment, salespersonId: customer.salespersonId ?? '' }),
    ...(initial ?? {}),
    salespersonId: initial ? (initial.salespersonId ?? '') : (customer.salespersonId ?? ''),
    visitOrder: initial?.visitOrder != null ? String(initial.visitOrder) : '',
  });
  const contacts = f.values.contacts as Site['contacts'];
  const setContact = (i: number, k: string, v: string) =>
    f.set(
      'contacts',
      contacts.map((c, j) => (j === i ? { ...c, [k]: v } : c)),
    );
  const save = () =>
    run(async () => {
      const v = f.values as any;
      const body: any = {
        code: v.code || undefined,
        name: v.name,
        type: v.type,
        subtype: v.subtype,
        address: v.address,
        postalCode: v.postalCode,
        city: v.city,
        country: v.country || 'PT',
        phone: v.phone,
        email: v.email,
        contacts: contacts.filter((c) => c.name),
        salespersonId: v.salespersonId || null,
        visitDay: v.visitDay,
        closingDay: v.closingDay ?? '',
        deliveryDay: v.deliveryDay ?? '',
        deliveryWindowStart: v.deliveryWindowStart ?? '',
        deliveryWindowEnd: v.deliveryWindowEnd ?? '',
        deliveryWindow2Start: v.deliveryWindow2Start ?? '',
        deliveryWindow2End: v.deliveryWindow2End ?? '',
        visitOrder: v.visitOrder ? Number(v.visitOrder) : null,
        deliveryNotes: v.deliveryNotes,
        isDefault: !!v.isDefault,
        active: !!v.active,
      };
      if (initial) await put(`/customers/${customer.id}/sites/${initial.id}`, body);
      else await post(`/customers/${customer.id}/sites`, body);
      qc.invalidateQueries({ queryKey: ['sites'] });
      onClose();
    }, 'Estabelecimento guardado');
  return (
    <Modal
      wide
      title={initial ? `Estabelecimento ${initial.code} · ${initial.name}` : `Novo estabelecimento de ${customer.name}`}
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={busy || !f.values.name} onClick={save}>
          Guardar
        </button>
      }
    >
      <p className="muted small">
        A fatura é sempre emitida ao cliente ({customer.name}, NIF {customer.taxId}). O estabelecimento é o local de entrega e de visita.
      </p>
      <div className="form-grid">
        <Field label="Código (automático)">
          <input {...f.bind('code')} placeholder="001" />
        </Field>
        <Field label="Nome comercial" className="span-2">
          <input autoFocus {...f.bind('name')} placeholder="Ex.: Restaurante Avenida" />
        </Field>
        <Field label="Tipo de estabelecimento">
          <input list="site-types" {...f.bind('type')} />
          <datalist id="site-types">
            {SEGMENTS.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </Field>
        <Field label="Subtipo">
          <input placeholder="Ex.: marisqueira, rooftop" {...f.bind('subtype')} />
        </Field>
        <Field label="Morada" className="span-2">
          <input {...f.bind('address')} />
        </Field>
        <PostalCodeField form={f} label="Código postal" />
        <Field label="Localidade">
          <input {...f.bind('city')} />
        </Field>
        <Field label="Telefone">
          <input {...f.bind('phone')} />
        </Field>
        <Field label="Email">
          <input type="email" {...f.bind('email')} />
        </Field>
        <Field label="Vendedor deste estabelecimento">
          <select {...f.bind('salespersonId')}>
            <option value="">— o do cliente —</option>
            {salespeople.map((s: any) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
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
          <input placeholder="Ex.: porta de serviço, ligar antes de chegar" {...f.bind('deliveryNotes')} />
        </Field>
      </div>
      <p className="muted small">
        Vazio: usa os dados da ficha do cliente. Estes dados são usados no picking, no planeamento de transportes e nas restantes tarefas de entrega. Automático: dia a seguir à
        visita; se o cliente fecha nesse dia, passa para o dia seguinte.
      </p>
      <h3 className="mt">Contactos do estabelecimento</h3>
      {contacts.map((c, i) => (
        <div className="form-grid" key={i} style={{ marginBottom: 8 }}>
          <Field label="Função">
            <select value={c.role} onChange={(e) => setContact(i, 'role', e.target.value)}>
              {['Gerente', 'Comprador', 'Chefe de cozinha', 'Chefe de sala', 'Receção', 'Outro'].map((r) => (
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
      <button className="btn small" onClick={() => f.set('contacts', [...contacts, { role: 'Gerente', name: '' }])}>
        + Contacto
      </button>
      <div className="row mt">
        <label className="field check">
          <input type="checkbox" {...f.check('isDefault')} /> Estabelecimento principal (proposto nos documentos)
        </label>
        <label className="field check">
          <input type="checkbox" {...f.check('active')} /> Ativo
        </label>
      </div>
    </Modal>
  );
}

/** Separador "Estabelecimentos" da ficha do cliente. */
export function CustomerSites({ customer }: { customer: any }) {
  const qc = useQueryClient();
  const { run } = useAction();
  const [edit, setEdit] = useState<Site | 'new' | null>(null);
  const { data: sites } = useQuery<Site[]>({ queryKey: ['sites', customer.id, 'all'], queryFn: () => get(`/customers/${customer.id}/sites`) });
  const total = (sites ?? []).reduce((s, x) => s + Number(x.sales12m ?? 0), 0);
  const remove = (s: Site) =>
    run(async () => {
      if (!confirm(`Remover o estabelecimento ${s.name}? Se já tiver documentos, fica apenas inativo.`)) return;
      await del(`/customers/${customer.id}/sites/${s.id}`);
      qc.invalidateQueries({ queryKey: ['sites'] });
    }, 'Estabelecimento removido');
  return (
    <div className="card flush">
      <div className="row" style={{ padding: '12px 16px', justifyContent: 'space-between' }}>
        <div>
          <h2 style={{ margin: 0 }}>Estabelecimentos</h2>
          <div className="muted small">
            Locais de entrega e pontos de venda do cliente. Cada um tem morada, tipo, contactos, vendedor e rota próprios; a faturação, o crédito e a conta corrente são do cliente.
          </div>
        </div>
        <button className="btn primary" onClick={() => setEdit('new')}>
          + Estabelecimento
        </button>
      </div>
      <DataTable
        rows={sites}
        empty="Sem estabelecimentos: os documentos usam a morada do cliente."
        rowClass={(s: Site) => (s.active ? '' : 'muted')}
        onRow={(s: Site) => setEdit(s)}
        columns={[
          { h: 'Código', r: (s: Site) => s.code },
          {
            h: 'Estabelecimento',
            r: (s: Site) => (
              <>
                <strong>{s.name}</strong> {s.isDefault && <Badge color="green" label="Principal" />} {!s.active && <Badge label="Inativo" />}
                <div className="muted small">{siteAddress(s)}</div>
              </>
            ),
          },
          { h: 'Tipo', r: (s: Site) => [s.type, s.subtype].filter(Boolean).join(' · ') },
          { h: 'Vendedor', r: (s: Site) => s.salespersonName ?? <span className="muted">do cliente</span> },
          { h: 'Visita', r: (s: Site) => [s.visitDay, s.visitOrder ? `${s.visitOrder}.º` : ''].filter(Boolean).join(' · ') },
          { h: 'Último doc.', r: (s: Site) => (s.lastDoc ? dmy(s.lastDoc) : '—') },
          { h: 'Vendas 12 m', num: true, r: (s: Site) => eur(s.sales12m) },
          { h: 'Peso', num: true, r: (s: Site) => (total > 0 ? `${Math.round((Number(s.sales12m ?? 0) / total) * 100)}%` : '—') },
          {
            h: '',
            r: (s: Site) => (
              <button
                className="btn small danger"
                onClick={(e) => {
                  e.stopPropagation();
                  remove(s);
                }}
              >
                Remover
              </button>
            ),
          },
        ]}
      />
      {edit && <SiteForm customer={customer} initial={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
