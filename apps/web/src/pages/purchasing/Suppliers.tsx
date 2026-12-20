import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { fmtInt, Kpi, KpiGrid } from '../../components/charts';
import { Badge, DataTable, Field, Loading, Modal, PageHead, ProductPicker, type ProductRef, SupplierPicker, type SupplierRef, useAction } from '../../components/ui';
import { del, post, put } from '../../lib/api';
import { dmy, eur, qty, today } from '../../lib/format';
import { n, numTxt, pctTxt, useFin, usePeriod } from '../finance/common';

const price = (v: unknown) => Number(v).toLocaleString('pt-PT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 4 });

// ───────────── Catálogos e tabelas de preços ─────────────

function CatalogForm({ row, onClose }: { row: any | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [supplier, setSupplier] = useState<SupplierRef | null>(row ? ({ id: row.supplierId, name: row.supplier } as SupplierRef) : null);
  const [product, setProduct] = useState<ProductRef | null>(row ? ({ id: row.productId, code: row.code, description: row.description } as ProductRef) : null);
  const [f, setF] = useState({
    supplierCode: row?.supplierCode ?? '',
    listPrice: row ? String(n(row.listPrice) || n(row.lastPrice)) : '',
    discountPct: row ? String(n(row.discountPct)) : '0',
    minQty: row ? String(n(row.minQty)) : '0',
    packQty: row ? String(n(row.packQty)) : '0',
    leadTimeDays: row?.leadTimeDays ?? '',
    validFrom: row?.validFrom ?? '',
    validTo: row?.validTo ?? '',
    preferred: !!row?.preferred,
  });
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const net = n(f.listPrice) * (1 - n(f.discountPct) / 100);
  const save = () =>
    run(async () => {
      await put('/purchasing/catalog', {
        supplierId: supplier!.id,
        productId: product!.id,
        supplierCode: f.supplierCode,
        listPrice: String(n(f.listPrice)),
        discountPct: String(n(f.discountPct)),
        minQty: String(n(f.minQty)),
        packQty: String(n(f.packQty)),
        leadTimeDays: f.leadTimeDays === '' ? null : Number(f.leadTimeDays),
        validFrom: f.validFrom || null,
        validTo: f.validTo || null,
        preferred: f.preferred,
      });
      qc.invalidateQueries();
      onClose();
    }, 'Preço guardado');
  return (
    <Modal
      title={row ? 'Editar preço de fornecedor' : 'Novo preço de fornecedor'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" disabled={busy || !supplier || !product || !(n(f.listPrice) > 0)} onClick={save}>
            Guardar
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Fornecedor">{row ? <input value={row.supplier} disabled /> : <SupplierPicker value={supplier} onChange={setSupplier} />}</Field>
        <Field label="Artigo">{row ? <input value={`${row.code} · ${row.description}`} disabled /> : <ProductPicker value={product} onChange={setProduct} />}</Field>
        <Field label="Referência do fornecedor">
          <input value={f.supplierCode} onChange={set('supplierCode')} maxLength={60} />
        </Field>
        <Field label="Preço de tabela (sem IVA)">
          <input inputMode="decimal" value={f.listPrice} onChange={set('listPrice')} />
        </Field>
        <Field label="Desconto %">
          <input inputMode="decimal" value={f.discountPct} onChange={set('discountPct')} />
        </Field>
        <Field label="Preço líquido">
          <input value={price(net)} disabled />
        </Field>
        <Field label="Quantidade mínima">
          <input inputMode="decimal" value={f.minQty} onChange={set('minQty')} />
        </Field>
        <Field label="Múltiplo de encomenda (embalagem)">
          <input inputMode="decimal" value={f.packQty} onChange={set('packQty')} />
        </Field>
        <Field label="Prazo de entrega (dias)">
          <input inputMode="numeric" value={f.leadTimeDays} onChange={set('leadTimeDays')} placeholder="o do fornecedor" />
        </Field>
        <Field label="Válido de">
          <input type="date" value={f.validFrom} onChange={set('validFrom')} />
        </Field>
        <Field label="Válido até">
          <input type="date" value={f.validTo} onChange={set('validTo')} />
        </Field>
        <label className="row" style={{ gap: 6, alignSelf: 'end' }}>
          <input type="checkbox" checked={f.preferred} onChange={set('preferred')} /> Fornecedor preferencial deste artigo
        </label>
      </div>
      <p className="muted small">Ao criar uma encomenda ou fatura a este fornecedor, as linhas novas usam este preço e desconto (se estiver dentro da validade).</p>
    </Modal>
  );
}

export function SupplierCatalog() {
  const qc = useQueryClient();
  const { run } = useAction();
  const [supplier, setSupplier] = useState<SupplierRef | null>(null);
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<any | null | false>(false);
  const { data } = useFin('/purchasing/catalog', { supplierId: supplier?.id, q: q || undefined });
  const rows: any[] | undefined = data;
  const remove = (r: any) =>
    confirm(`Retirar ${r.code} do catálogo de ${r.supplier}?`) &&
    run(async () => {
      await del(`/purchasing/catalog/${r.id}`);
      qc.invalidateQueries();
    }, 'Retirado do catálogo');
  const expired = (r: any) => r.validTo && r.validTo < today();
  return (
    <>
      <PageHead title="📒 Catálogos e tabelas de preços" sub="Preços, descontos, mínimos e prazos acordados com cada fornecedor, comparados com o último preço pago">
        <button className="btn primary" onClick={() => setEdit(null)}>
          + Preço
        </button>
      </PageHead>
      <div className="card row" style={{ marginBottom: 12, gap: 12, flexWrap: 'wrap' }}>
        <Field label="Fornecedor">
          <SupplierPicker value={supplier} onChange={setSupplier} />
        </Field>
        <Field label="Pesquisar artigo">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="código ou descrição" />
        </Field>
      </div>
      {rows && (
        <KpiGrid>
          <Kpi label="Preços no catálogo" value={rows.length} fmt={fmtInt} />
          <Kpi label="Artigos com vários fornecedores" value={rows.filter((r) => r.suppliers > 1).length} fmt={fmtInt} />
          <Kpi
            label="Mais caros que a alternativa"
            value={rows.filter((r) => r.suppliers > 1 && n(r.netPrice) > n(r.bestPrice) + 1e-6).length}
            fmt={fmtInt}
            tone={rows.some((r) => r.suppliers > 1 && n(r.netPrice) > n(r.bestPrice) + 1e-6) ? 'warn' : 'good'}
          />
          <Kpi label="Preços fora de validade" value={rows.filter(expired).length} fmt={fmtInt} tone={rows.some(expired) ? 'warn' : undefined} />
        </KpiGrid>
      )}
      <DataTable
        rows={rows}
        empty="Sem preços no catálogo. Os preços das faturas de fornecedor entram aqui automaticamente."
        onRow={(r: any) => setEdit(r)}
        columns={[
          { h: 'Fornecedor', r: (r: any) => r.supplier },
          { h: 'Artigo', r: (r: any) => `${r.code} · ${r.description}` },
          { h: 'Ref. fornecedor', r: (r: any) => r.supplierCode || '—' },
          { h: 'Tabela', r: (r: any) => price(r.listPrice), num: true },
          { h: 'Desc.', r: (r: any) => (n(r.discountPct) ? pctTxt(n(r.discountPct), 2) : '—'), num: true },
          {
            h: 'Líquido',
            r: (r: any) => (
              <strong
                style={{ color: r.suppliers > 1 && n(r.netPrice) > n(r.bestPrice) + 1e-6 ? 'var(--red)' : undefined }}
                title={r.suppliers > 1 ? `Melhor: ${price(r.bestPrice)}` : undefined}
              >
                {price(r.netPrice)}
              </strong>
            ),
            num: true,
          },
          { h: 'Último pago', r: (r: any) => (r.lastPrice ? `${price(r.lastPrice)} · ${dmy(r.lastDate)}` : '—'), num: true },
          { h: 'Mín./emb.', r: (r: any) => `${n(r.minQty) ? qty(r.minQty) : '—'} / ${n(r.packQty) ? qty(r.packQty) : '—'}`, num: true },
          { h: 'Prazo', r: (r: any) => (r.leadTimeDays != null ? `${r.leadTimeDays} d` : '—'), num: true },
          {
            h: 'Validade',
            r: (r: any) =>
              expired(r) ? <Badge color="red" label={`Expirou ${dmy(r.validTo)}`} /> : r.validTo ? `até ${dmy(r.validTo)}` : r.validFrom ? `desde ${dmy(r.validFrom)}` : '—',
          },
          { h: '', r: (r: any) => (r.preferred ? <Badge color="green" label="Preferencial" /> : '') },
          {
            h: '',
            r: (r: any) => (
              <button
                className="btn small danger"
                onClick={(e) => {
                  e.stopPropagation();
                  remove(r);
                }}
              >
                ✕
              </button>
            ),
          },
        ]}
      />
      {edit !== false && <CatalogForm row={edit} onClose={() => setEdit(false)} />}
    </>
  );
}

// ───────────── Condições comerciais ─────────────

const COND_FIELDS: Array<[string, string, string]> = [
  ['discountPct', 'Desconto comercial geral %', 'decimal'],
  ['promptPaymentPct', 'Desconto de pronto pagamento %', 'decimal'],
  ['promptPaymentDays', 'Pronto pagamento até (dias)', 'numeric'],
  ['minOrderValue', 'Encomenda mínima (€)', 'decimal'],
  ['freeShippingFrom', 'Portes grátis a partir de (€)', 'decimal'],
  ['shippingCost', 'Portes (€)', 'decimal'],
  ['deliveryDays', 'Dias de entrega', 'text'],
  ['incoterm', 'Incoterm / condições de entrega', 'text'],
];

function ConditionsForm({ row, onClose }: { row: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [terms, setTerms] = useState(String(row.paymentTermsDays ?? 0));
  const [lead, setLead] = useState(String(row.leadTimeDays ?? 0));
  const [c, setC] = useState<Record<string, string>>({ notes: '', ...Object.fromEntries(COND_FIELDS.map(([k]) => [k, ''])), ...row.conditions });
  const save = () =>
    run(async () => {
      await put(`/purchasing/conditions/${row.id}`, {
        paymentTermsDays: Number(terms) || 0,
        leadTimeDays: Number(lead) || 0,
        conditions: Object.fromEntries(Object.entries(c).filter(([, v]) => v !== '' && v != null)),
      });
      qc.invalidateQueries();
      onClose();
    }, 'Condições guardadas');
  return (
    <Modal
      title={`Condições comerciais · ${row.name}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" disabled={busy} onClick={save}>
            Guardar
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Prazo de pagamento (dias)">
          <input inputMode="numeric" value={terms} onChange={(e) => setTerms(e.target.value)} />
        </Field>
        <Field label="Prazo de entrega (dias)">
          <input inputMode="numeric" value={lead} onChange={(e) => setLead(e.target.value)} />
        </Field>
        {COND_FIELDS.map(([k, label, mode]) => (
          <Field key={k} label={label}>
            <input inputMode={mode === 'text' ? undefined : (mode as 'decimal')} value={c[k] ?? ''} onChange={(e) => setC({ ...c, [k]: e.target.value })} />
          </Field>
        ))}
      </div>
      <Field label="Notas">
        <textarea rows={3} value={c.notes ?? ''} onChange={(e) => setC({ ...c, notes: e.target.value })} />
      </Field>
    </Modal>
  );
}

export function SupplierConditions() {
  const nav = useNavigate();
  const { data } = useFin('/purchasing/conditions');
  const [edit, setEdit] = useState<any>(null);
  const [all, setAll] = useState(false);
  const rows = (data as any[] | undefined)?.filter((r) => all || (r.active && n(r.purchases12m) > 0) || Object.keys(r.conditions ?? {}).length);
  return (
    <>
      <PageHead
        title="🤝 Condições comerciais"
        sub="Prazos, descontos, encomenda mínima e portes acordados com cada fornecedor — o prazo real de pagamento mostra se está a ser cumprido"
      >
        <label className="row" style={{ gap: 6 }}>
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Todos os fornecedores
        </label>
      </PageHead>
      <DataTable
        rows={rows}
        onRow={(r: any) => setEdit(r)}
        columns={[
          { h: 'Código', r: (r: any) => r.code },
          { h: 'Fornecedor', r: (r: any) => r.name },
          { h: 'Prazo pagamento', r: (r: any) => `${r.paymentTermsDays} d`, num: true },
          {
            h: 'Prazo real',
            r: (r: any) =>
              r.avgPayDays == null ? '—' : <span style={{ color: r.avgPayDays > r.paymentTermsDays + 5 ? 'var(--red)' : undefined }}>{numTxt(r.avgPayDays, 0)} d</span>,
            num: true,
          },
          { h: 'Entrega', r: (r: any) => `${r.leadTimeDays} d`, num: true },
          { h: 'Desconto', r: (r: any) => (r.conditions?.discountPct ? `${r.conditions.discountPct}%` : '—'), num: true },
          {
            h: 'Pronto pag.',
            r: (r: any) => (r.conditions?.promptPaymentPct ? `${r.conditions.promptPaymentPct}% a ${r.conditions.promptPaymentDays ?? '?'} d` : '—'),
          },
          { h: 'Enc. mínima', r: (r: any) => (r.conditions?.minOrderValue ? eur(r.conditions.minOrderValue) : '—'), num: true },
          { h: 'Portes grátis', r: (r: any) => (r.conditions?.freeShippingFrom ? `≥ ${eur(r.conditions.freeShippingFrom)}` : '—'), num: true },
          { h: 'Compras 12 m', r: (r: any) => eur(r.purchases12m), num: true },
          {
            h: '',
            r: (r: any) => (
              <span className="row" style={{ gap: 4 }}>
                {r.catalogItems > 0 && <Badge color="blue" label={`${r.catalogItems} preços`} />}
                {r.contracts > 0 && <Badge color="green" label={`${r.contracts} contrato(s)`} />}
              </span>
            ),
          },
          {
            h: '',
            r: (r: any) => (
              <button
                className="btn small"
                onClick={(e) => {
                  e.stopPropagation();
                  nav(`/compras/fornecedores/${r.id}`);
                }}
              >
                Ficha
              </button>
            ),
          },
        ]}
      />
      {edit && <ConditionsForm row={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

// ───────────── Avaliação de fornecedores ─────────────

const GRADE_COLOR: Record<string, string> = { A: 'green', B: 'teal', C: 'orange', D: 'red' };

function Stars({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <span className="row" style={{ gap: 2 }}>
      {[1, 2, 3, 4, 5].map((i) => (
        <button key={i} type="button" className="btn small" style={{ minWidth: 34, opacity: i <= value ? 1 : 0.35 }} onClick={() => onChange(i)} aria-label={`${i} de 5`}>
          ★
        </button>
      ))}
    </span>
  );
}

function EvaluationForm({ supplier: initial, onClose }: { supplier?: { id: string; name: string }; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [supplier, setSupplier] = useState<SupplierRef | null>((initial as SupplierRef) ?? null);
  const [v, setV] = useState({ quality: 4, service: 4, price: 3, notes: '' });
  const save = () =>
    run(async () => {
      await post('/purchasing/evaluations', { supplierId: supplier!.id, ...v });
      qc.invalidateQueries();
      onClose();
    }, 'Avaliação registada');
  return (
    <Modal
      title="Avaliar fornecedor"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" disabled={busy || !supplier} onClick={save}>
            Guardar
          </button>
        </>
      }
    >
      <Field label="Fornecedor">
        <SupplierPicker value={supplier} onChange={setSupplier} />
      </Field>
      {(
        [
          ['quality', 'Qualidade dos produtos'],
          ['service', 'Serviço e comunicação'],
          ['price', 'Preço e condições'],
        ] as const
      ).map(([k, label]) => (
        <Field key={k} label={label}>
          <Stars value={v[k]} onChange={(x) => setV({ ...v, [k]: x })} />
        </Field>
      ))}
      <Field label="Notas">
        <textarea rows={3} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />
      </Field>
    </Modal>
  );
}

export function SupplierEvaluation() {
  const nav = useNavigate();
  const p = usePeriod(`${Number(today().slice(0, 4)) - 1}${today().slice(4)}`);
  const { data: d } = useFin('/purchasing/evaluation', { from: p.from, to: p.to });
  const { data: hist } = useFin('/purchasing/evaluations');
  const [form, setForm] = useState<{ id: string; name: string } | null | false>(false);
  return (
    <>
      <PageHead
        title="⭐ Avaliação de fornecedores"
        sub="Nota de 0 a 100: pontualidade (30%), cumprimento (20%), qualidade (25%), preço face aos outros fornecedores (10%) e avaliação manual (15%)"
      >
        <button className="btn primary" onClick={() => setForm(null)}>
          + Avaliar
        </button>
      </PageHead>
      {p.bar}
      {!d ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            {(['A', 'B', 'C', 'D'] as const).map((g) => (
              <Kpi
                key={g}
                label={`Classe ${g}`}
                value={d.rows.filter((r: any) => r.grade === g).length}
                fmt={fmtInt}
                tone={g === 'A' ? 'good' : g === 'D' ? 'bad' : g === 'C' ? 'warn' : undefined}
                sub={{ A: '≥ 85 pontos', B: '70 a 84', C: '55 a 69', D: '< 55 — rever a relação' }[g]}
              />
            ))}
          </KpiGrid>
          <DataTable
            rows={d.rows}
            onRow={(r: any) => nav(`/compras/fornecedores/${r.supplierId}`)}
            columns={[
              { h: 'Fornecedor', r: (r: any) => `${r.code} · ${r.name}` },
              { h: 'Compras', r: (r: any) => eur(r.purchases), num: true },
              { h: 'A tempo', r: (r: any) => pctTxt(r.onTimePct, 0), num: true },
              { h: 'Prazo', r: (r: any) => (r.leadTimeDays == null ? '—' : `${numTxt(r.leadTimeDays, 1)} d`), num: true },
              { h: 'Cumprimento', r: (r: any) => pctTxt(r.fillRatePct, 0), num: true },
              { h: 'NC', r: (r: any) => (r.ncCount ? `${r.ncCount} (${pctTxt(r.ncRatePct)})` : '—'), num: true },
              { h: 'Reclam.', r: (r: any) => r.claims || '—', num: true },
              {
                h: 'Índice preço',
                r: (r: any) =>
                  r.priceIndex == null ? (
                    '—'
                  ) : (
                    <span style={{ color: r.priceIndex > 103 ? 'var(--red)' : r.priceIndex < 97 ? 'var(--green)' : undefined }}>{numTxt(r.priceIndex, 0)}</span>
                  ),
                num: true,
              },
              { h: 'Manual', r: (r: any) => (r.manual ? `${numTxt((r.manual.quality + r.manual.service + r.manual.price) / 3, 1)} ★` : '—'), num: true },
              { h: 'Nota', r: (r: any) => <strong>{r.score ?? '—'}</strong>, num: true },
              { h: 'Classe', r: (r: any) => (r.grade ? <Badge color={GRADE_COLOR[r.grade]} label={r.grade} /> : '—') },
              {
                h: '',
                r: (r: any) => (
                  <button
                    className="btn small"
                    onClick={(e) => {
                      e.stopPropagation();
                      setForm({ id: r.supplierId, name: r.name });
                    }}
                  >
                    ★ Avaliar
                  </button>
                ),
              },
            ]}
          />
          <p className="muted small">Índice de preço: 100 = média dos fornecedores para os mesmos artigos; acima de 100 é mais caro.</p>
          <h3>Avaliações registadas</h3>
          <DataTable
            rows={hist}
            empty="Sem avaliações manuais."
            columns={[
              { h: 'Data', r: (r: any) => dmy(r.date) },
              { h: 'Fornecedor', r: (r: any) => r.supplier },
              { h: 'Qualidade', r: (r: any) => '★'.repeat(r.quality) },
              { h: 'Serviço', r: (r: any) => '★'.repeat(r.service) },
              { h: 'Preço', r: (r: any) => '★'.repeat(r.price) },
              { h: 'Notas', r: (r: any) => r.notes || '—' },
              { h: 'Por', r: (r: any) => r.user },
            ]}
          />
        </>
      )}
      {form !== false && <EvaluationForm supplier={form ?? undefined} onClose={() => setForm(false)} />}
    </>
  );
}
