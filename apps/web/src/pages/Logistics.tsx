import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { get, post, qs } from '../lib/api';
import { DELIVERY, DOC_NAMES, dmy, dmyhm, MOVEMENT_TYPES, STATUS } from '../lib/format';
import { Badge, DataTable, Field, PageHead, useAction } from '../components/ui';

/** Lista de documentos de transporte */
export function Guides() {
  const nav = useNavigate();
  const [f, setF] = useState({ type: MOVEMENT_TYPES.join(','), q: '', from: '', to: '' });
  const { data } = useQuery({ queryKey: ['guides', f], queryFn: () => get('/documents' + qs(f)) });
  return (
    <>
      <PageHead title="Guias de transporte" sub="GT, GR, GA e GD: assinadas, com ATCUD e exportadas no SAF-T (MovementOfGoods)">
        <Link className="btn" to="/vendas/novo?type=GA">
          + Transferência (GA)
        </Link>
        <Link className="btn" to="/vendas/novo?type=GD">
          + Devolução a fornecedor (GD)
        </Link>
        <Link className="btn primary" to="/vendas/novo?type=GT">
          + Guia de transporte
        </Link>
      </PageHead>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="form-grid">
          <Field label="Tipo">
            <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
              <option value={MOVEMENT_TYPES.join(',')}>Todas</option>
              {MOVEMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t} · {DOC_NAMES[t]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Pesquisa">
            <input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Número ou destinatário" />
          </Field>
          <Field label="De">
            <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
          </Field>
          <Field label="Até">
            <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
          </Field>
        </div>
      </div>
      <div className="card flush">
        <DataTable
          rows={data}
          onRow={(d: any) => nav(`/vendas/documentos/${d.id}`)}
          rowClass={(d: any) => (d.status === 'A' ? 'cancelled' : '')}
          columns={[
            { h: 'Número', r: (d: any) => <strong>{d.fullNumber}</strong> },
            { h: 'Data', r: (d: any) => dmy(d.date) },
            { h: 'Destinatário', r: (d: any) => d.customerName },
            { h: 'Início', r: (d: any) => dmyhm(d.movementStartTime) },
            { h: 'Matrícula', r: (d: any) => d.vehiclePlate },
            { h: 'Código AT', r: (d: any) => d.atDocCodeId ?? <span className="muted">por comunicar</span> },
            { h: 'Entrega', r: (d: any) => <Badge value={d.deliveryStatus} label={DELIVERY[d.deliveryStatus]} /> },
            { h: 'Estado', r: (d: any) => <Badge value={d.status} label={STATUS[d.status]} /> },
          ]}
        />
      </div>
    </>
  );
}

/** Quadro de entregas: guias por estado de entrega */
export function Deliveries() {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [day, setDay] = useState('');
  const { data = [] } = useQuery({
    queryKey: ['deliveries', day],
    queryFn: () => get('/documents' + qs({ type: 'GT,GR,GA,GD', status: undefined, from: day || undefined, to: day || undefined })),
  });
  const active = data.filter((d: any) => d.status !== 'A');
  const move = (id: string, status: string) =>
    run(async () => {
      await post(`/documents/${id}/delivery`, { status });
      qc.invalidateQueries();
    });
  const columns: Array<[string, string]> = [
    ['PENDING', 'Por expedir'],
    ['IN_TRANSIT', 'Em trânsito'],
    ['DELIVERED', 'Entregues'],
    ['FAILED', 'Não entregues'],
  ];
  const next: Record<string, Array<[string, string]>> = {
    PENDING: [['IN_TRANSIT', 'Expedir']],
    IN_TRANSIT: [
      ['DELIVERED', 'Entregue'],
      ['FAILED', 'Falhou'],
    ],
    FAILED: [['IN_TRANSIT', 'Reenviar']],
    DELIVERED: [],
  };
  return (
    <>
      <PageHead title="Entregas" sub="Acompanhamento das guias desde a expedição até à entrega">
        <Field label="Dia da guia">
          <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
      </PageHead>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
        {columns.map(([k, label]) => {
          const items = active.filter((d: any) => d.deliveryStatus === k);
          return (
            <div key={k} className="card" style={{ background: 'var(--page)', boxShadow: 'none', border: '1px solid var(--line)' }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <h3 style={{ margin: 0 }}>{label}</h3>
                <Badge value={k} label={String(items.length)} />
              </div>
              {items.length === 0 && <div className="muted small mt">Sem guias</div>}
              {items.map((d: any) => (
                <div key={d.id} className="card mt" style={{ padding: 12 }}>
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <Link to={`/vendas/documentos/${d.id}`}>
                      <strong>{d.fullNumber}</strong>
                    </Link>
                    <span className="muted small">{dmyhm(d.movementStartTime)}</span>
                  </div>
                  <div>{d.customerName}</div>
                  <div className="muted small">
                    {(d.shipTo as any)?.address}, {(d.shipTo as any)?.city}
                  </div>
                  <div className="muted small">
                    {d.vehiclePlate || 'sem matrícula'} · {d.atDocCodeId ? `AT ${d.atDocCodeId}` : <span style={{ color: '#a24e00' }}>sem código AT</span>}
                  </div>
                  {next[k].length > 0 && (
                    <div className="row" style={{ marginTop: 8 }}>
                      {next[k].map(([s, l]) => (
                        <button key={s} className="btn small" disabled={busy} onClick={() => move(d.id, s)}>
                          {l}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </>
  );
}
