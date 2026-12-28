import { useQuery } from '@tanstack/react-query';
import { get } from '../lib/api';
import { dmy, eur, qty } from '../lib/format';
import { Loading, Modal, PrintPdf } from './ui';
import type { MissingLine } from './Backorder';

/** Pré-visualização de uma nota de encomenda (ou outro documento de venda) numa janela, sem sair do ecrã atual. */
/** missing: encomenda que voltou do picking com faltas — mostra só os artigos e quantidades por satisfazer */
export function OrderPreview({ id, onClose, missing }: { id: string; onClose: () => void; missing?: MissingLine[] | null }) {
  const { data: d } = useQuery({ queryKey: ['doc', id], queryFn: () => get<any>(`/documents/${id}`) });
  return (
    <Modal
      title={d ? `Nota de encomenda ${d.fullNumber}` : 'Nota de encomenda'}
      onClose={onClose}
      wide
      footer={
        d && (
          <>
            <PrintPdf path={`/documents/${d.id}/pdf`} fileName={`${d.fullNumber.replace(/[\\/ ]+/g, '_')}.pdf`} />
            <a className="btn" href={`/vendas/documentos/${d.id}`} target="_blank" rel="noreferrer">
              Abrir documento ↗
            </a>
            <button className="btn primary" onClick={onClose}>
              Fechar
            </button>
          </>
        )
      }
    >
      {!d ? (
        <Loading />
      ) : (
        <>
          <div className="order-prev-head">
            <div>
              <div className="muted small">Cliente</div>
              <b>{d.customerName}</b>
              <div className="small">{[d.customerAddress, `${d.customerPostalCode} ${d.customerCity}`.trim()].filter(Boolean).join(' · ')}</div>
              {d.siteName && <div className="small">🏪 {d.siteName}</div>}
            </div>
            <div>
              <div className="muted small">Data</div>
              <b>{dmy(d.date)}</b>
              {d.dueDate && <div className="small">Entrega prevista: {dmy(d.dueDate)}</div>}
            </div>
            {(d.shipTo?.address || d.shipTo?.city) && (
              <div>
                <div className="muted small">Local de descarga</div>
                <div className="small">{[d.shipTo.address, `${d.shipTo.postalCode ?? ''} ${d.shipTo.city ?? ''}`.trim()].filter(Boolean).join(' · ')}</div>
              </div>
            )}
          </div>
          {d.notes && (
            <div className="alert info" style={{ margin: '10px 0' }}>
              📝 {d.notes}
            </div>
          )}
          {d.deliveryNotes && (
            <div className="alert info" style={{ margin: '10px 0' }}>
              🚚 {d.deliveryNotes}
            </div>
          )}
          {missing ? (
            <>
              <div className="alert warn" style={{ margin: '10px 0' }}>
                Parte desta encomenda já foi faturada. Ficam por satisfazer só estes artigos:
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Artigo</th>
                      <th>Descrição</th>
                      <th className="num">Por satisfazer</th>
                      <th>Un.</th>
                      <th className="num">Stock disponível</th>
                    </tr>
                  </thead>
                  <tbody>
                    {missing.map((m) => (
                      <tr key={m.lineId}>
                        <td>
                          <b>{m.code}</b>
                        </td>
                        <td>{m.description}</td>
                        <td className="num">{qty(m.quantity)}</td>
                        <td>{m.unit}</td>
                        <td className="num" style={{ color: m.available > 0 ? undefined : '#c77700' }}>
                          {m.available > 0 ? qty(m.available) : 'sem stock'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Artigo</th>
                      <th>Descrição</th>
                      <th className="num">Qtd.</th>
                      <th>Un.</th>
                      <th className="num">Preço</th>
                      <th className="num">Desc.</th>
                      <th className="num">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.lines.map((l: any) => (
                      <tr key={l.id}>
                        <td>
                          <b>{l.productCode}</b>
                        </td>
                        <td>
                          {l.description}
                          {Number(l.discountPct) >= 100 && (
                            <span className="badge green" style={{ marginLeft: 6 }}>
                              oferta
                            </span>
                          )}
                        </td>
                        <td className="num">{qty(l.quantity)}</td>
                        <td>{l.unit}</td>
                        <td className="num">{eur(l.unitPrice)}</td>
                        <td className="num">
                          {[l.discountPct, l.discount2Pct]
                            .filter((x: string) => Number(x))
                            .map((x: string) => `${Number(x)}%`)
                            .join(' + ') || '—'}
                        </td>
                        <td className="num">{eur(l.netAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="order-prev-tot">
                <span>Sem IVA {eur(d.netTotal)}</span>
                <span>IVA {eur(d.taxTotal)}</span>
                <b>Total {eur(d.grossTotal)}</b>
              </div>
            </>
          )}
        </>
      )}
    </Modal>
  );
}
