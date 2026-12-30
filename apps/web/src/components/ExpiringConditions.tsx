import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dmy, eur } from '../lib/format';
import { Modal, useAction } from './ui';

const DISMISS = 'erp.expiring.dismissed';

/**
 * Aviso de fim de validade das condições especiais (preços especiais e rappel): a partir de dezembro, ou 31 dias antes,
 * e até 90 dias depois de terminarem. Pergunta se se prolongam por mais um ano.
 */
export function ExpiringConditionsBanner() {
  const { can, company } = useAuth();
  const manager = can('MANAGER');
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem(DISMISS) === `${company?.id}:${new Date().toISOString().slice(0, 10)}`);
  const [open, setOpen] = useState(false);
  const { data } = useQuery({
    queryKey: ['expiring-conditions', company?.id],
    queryFn: () => get<any>('/commercial/special-conditions/expiring'),
    enabled: manager && !!company,
    staleTime: 10 * 60_000,
  });
  const total = (data?.prices?.length ?? 0) + (data?.rappels?.length ?? 0);
  if (!manager || !total) return null;
  const expired = [...data.prices, ...data.rappels].some((x: any) => x.expired);
  return (
    <>
      {!dismissed && (
        <div className="alert warn row" style={{ marginBottom: 12, gap: 10, alignItems: 'center' }}>
          <span className="grow">
            ⏰ {expired ? 'Terminaram' : 'Terminam'} as condições especiais de <strong>{data.customers}</strong> {data.customers === 1 ? 'cliente' : 'clientes'}
            {data.prices.length ? ` · ${data.prices.length} preços especiais` : ''}
            {data.rappels.length ? ` · ${data.rappels.length} acordos de rappel` : ''}. Quer prolongar por mais um ano?
          </span>
          <button className="btn small primary" onClick={() => setOpen(true)}>
            Rever e prolongar
          </button>
          <button
            className="btn small"
            onClick={() => {
              sessionStorage.setItem(DISMISS, `${company?.id}:${new Date().toISOString().slice(0, 10)}`);
              setDismissed(true);
            }}
          >
            Mais tarde
          </button>
        </div>
      )}
      {open && <ExtendModal data={data} onClose={() => setOpen(false)} />}
    </>
  );
}

function ExtendModal({ data, onClose }: { data: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [prices, setPrices] = useState<Set<string>>(() => new Set(data.prices.map((x: any) => x.id)));
  const [rappels, setRappels] = useState<Set<string>>(() => new Set(data.rappels.map((x: any) => x.id)));
  const toggle = (s: Set<string>, set: (v: Set<string>) => void, id: string) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    set(n);
  };
  const all = (list: any[], s: Set<string>, set: (v: Set<string>) => void) => set(s.size === list.length ? new Set() : new Set(list.map((x) => x.id)));
  return (
    <Modal
      title="⏰ Condições especiais a terminar"
      wide
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Fechar
          </button>
          <button
            className="btn primary"
            disabled={busy || (!prices.size && !rappels.size)}
            onClick={() =>
              run(
                async () => {
                  const r = await post<any>('/commercial/special-conditions/extend', { priceIds: [...prices], contractIds: [...rappels] });
                  qc.invalidateQueries();
                  onClose();
                  return r;
                },
                (r: any) => `Prolongados: ${r.prices} preços e ${r.rappels} acordos de rappel`,
              )
            }
          >
            Prolongar mais um ano ({prices.size + rappels.size})
          </button>
        </>
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>
        Os preços especiais escolhidos passam a terminar um ano depois. Para cada rappel escolhido é criado o acordo do ano seguinte, com as mesmas condições; o ano que fecha
        mantém-se para o cálculo e pagamento do rappel. O que não for prolongado deixa de se aplicar nos documentos depois da data de fim.
      </p>
      {data.prices.length > 0 && (
        <>
          <h3>
            Preços especiais{' '}
            <button className="btn small" onClick={() => all(data.prices, prices, setPrices)}>
              {prices.size === data.prices.length ? 'Nenhum' : 'Todos'}
            </button>
          </h3>
          <div className="table-wrap" style={{ maxHeight: 300, overflow: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th />
                  <th>Cliente</th>
                  <th>Artigo</th>
                  <th>Condição</th>
                  <th>Fim</th>
                </tr>
              </thead>
              <tbody>
                {data.prices.map((x: any) => (
                  <tr key={x.id} onClick={() => toggle(prices, setPrices, x.id)} style={{ cursor: 'pointer' }}>
                    <td>
                      <input type="checkbox" style={{ width: 'auto' }} checked={prices.has(x.id)} readOnly />
                    </td>
                    <td>{x.customer}</td>
                    <td>
                      {x.code} · {x.description}
                    </td>
                    <td>{x.mode === 'DISCOUNT' ? `Desc. 1 de ${Number(x.discountPct)}%` : `${eur(x.price)}${Number(x.discountPct) ? ` − ${Number(x.discountPct)}%` : ''}`}</td>
                    <td style={{ color: x.expired ? '#b42318' : undefined }}>
                      {dmy(x.endDate)}
                      {x.expired ? ' (terminou)' : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {data.rappels.length > 0 && (
        <>
          <h3>
            Rappel{' '}
            <button className="btn small" onClick={() => all(data.rappels, rappels, setRappels)}>
              {rappels.size === data.rappels.length ? 'Nenhum' : 'Todos'}
            </button>
          </h3>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th />
                  <th>Cliente</th>
                  <th>Acordo</th>
                  <th>Parceiro</th>
                  <th>Fim</th>
                </tr>
              </thead>
              <tbody>
                {data.rappels.map((x: any) => (
                  <tr key={x.id} onClick={() => toggle(rappels, setRappels, x.id)} style={{ cursor: 'pointer' }}>
                    <td>
                      <input type="checkbox" style={{ width: 'auto' }} checked={rappels.has(x.id)} readOnly />
                    </td>
                    <td>{x.customer}</td>
                    <td>{x.title}</td>
                    <td>{x.partner ?? 'Todos'}</td>
                    <td style={{ color: x.expired ? '#b42318' : undefined }}>
                      {dmy(x.endDate)}
                      {x.expired ? ' (terminou)' : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="small" style={{ marginBottom: 0 }}>
        <Link to="/vendas/precos/clientes" onClick={onClose}>
          Ver todos os preços especiais
        </Link>{' '}
        ·{' '}
        <Link to="/vendas/precos/rappel" onClick={onClose}>
          Ver o rappel
        </Link>
      </p>
    </Modal>
  );
}
