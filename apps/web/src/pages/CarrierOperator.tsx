import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { get, post } from '../lib/api';
import { dmy, dmyhm } from '../lib/format';
import { Badge, DataTable, Field, PageHead, useAction } from '../components/ui';

const DELIVERY: Record<string, string> = { PENDING: 'Por expedir', IN_TRANSIT: 'Em trânsito', DELIVERED: 'Entregue', FAILED: 'Não entregue' };

/** Descarrega texto como ficheiro (funciona no Safari do iPad) */
function saveText(name: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function CarrierOperator() {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data: carriers = [] } = useQuery<any[]>({ queryKey: ['/carriers'], queryFn: () => get('/carriers') });
  const [carrierId, setCarrierId] = useState('');
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<any>(null);
  useEffect(() => {
    if (!carrierId && carriers.length) setCarrierId((carriers.find((c) => c.isOperator) ?? carriers[0]).id);
  }, [carriers, carrierId]);
  const carrier = carriers.find((c) => c.id === carrierId);
  const { data: docs } = useQuery<any[]>({
    queryKey: ['carrier-pending', carrierId, all],
    queryFn: () => get(`/carriers/pending/${carrierId}${all ? '?all=1' : ''}`),
    enabled: !!carrierId,
  });
  const toSend = (docs ?? []).filter((d) => !d.sentToCarrierAt);
  const toggle = (id: string) => {
    const n = new Set(picked);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setPicked(n);
  };
  const exportNow = (ids?: string[]) =>
    run(async () => {
      const r = await post(`/carriers/export/${carrierId}`, ids?.length ? { ids } : {});
      saveText(r.filename, r.csv);
      setPicked(new Set());
      qc.invalidateQueries({ queryKey: ['carrier-pending'] });
      setResult({ kind: 'export', ...r });
    }, 'Ficheiro de expedições gerado');
  const importFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    run(async () => {
      const csv = await f.text();
      const r = await post(`/carriers/import/${carrierId}`, { csv });
      qc.invalidateQueries({ queryKey: ['carrier-pending'] });
      setResult({ kind: 'import', ...r });
    }, 'Estados importados');
  };

  if (!carriers.length)
    return (
      <>
        <PageHead title="Operador logístico" />
        <div className="card">
          <p>Ainda não há transportadores nem operadores logísticos.</p>
          <p>
            Crie-os em <Link to="/configuracao?tab=transportadores">Configuração → Transportadores</Link>. Depois pode associar um armazém ao operador (Configuração → Armazéns)
            para que tudo o que sai desse armazém lhe seja atribuído automaticamente, ou escolher o transportador em cada guia.
          </p>
        </div>
      </>
    );

  return (
    <>
      <PageHead title="Operador logístico" sub="Expedições por transportador: enviar as guias ao operador e receber os estados de entrega" />
      <div className="card row" style={{ alignItems: 'flex-end', marginBottom: 12 }}>
        <Field label="Transportador / operador">
          <select className="an-sel" value={carrierId} onChange={(e) => (setCarrierId(e.target.value), setPicked(new Set()))}>
            {carriers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.isOperator ? ' (operador)' : ''}
              </option>
            ))}
          </select>
        </Field>
        <label className="field check">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Mostrar também as já enviadas
        </label>
        <span className="grow" />
        <button className="btn primary" disabled={busy || !toSend.length} onClick={() => exportNow(picked.size ? [...picked] : undefined)}>
          ⬇ Enviar {picked.size ? `${picked.size} selecionadas` : `${toSend.length} por enviar`} (ficheiro)
        </button>
        <label className={`btn ${busy ? 'disabled' : ''}`}>
          ⬆ Importar estados do operador
          <input type="file" accept=".csv,.txt,text/csv" hidden onChange={importFile} />
        </label>
      </div>
      {carrier && (
        <p className="muted small">
          {carrier.taxId && `NIF ${carrier.taxId} · `}
          {carrier.accountCode && `N.º de cliente ${carrier.accountCode} · `}
          {carrier.email ? (
            <>
              Envio por email para <a href={`mailto:${carrier.email}?subject=${encodeURIComponent('Expedições')}`}>{carrier.email}</a> (anexe o ficheiro descarregado)
            </>
          ) : (
            'Sem email de expedição definido'
          )}
        </p>
      )}
      {result?.kind === 'export' && (
        <div className="alert info">
          Ficheiro {result.filename}: {result.documents} documentos, {result.lines} linhas. Os documentos ficaram marcados como enviados ao operador.
        </div>
      )}
      {result?.kind === 'import' && (
        <div className={`alert ${result.notFound.length || result.unknownStatus.length ? '' : 'info'}`}>
          {result.updated} documentos atualizados ({result.documents} no ficheiro).
          {result.notFound.length > 0 && ` Não encontrados: ${result.notFound.slice(0, 10).join(', ')}${result.notFound.length > 10 ? '…' : ''}.`}
          {result.unknownStatus.length > 0 && ` Estados não reconhecidos: ${result.unknownStatus.slice(0, 5).join(', ')}.`}
        </div>
      )}
      <div className="card flush">
        <DataTable
          rows={docs}
          columns={[
            {
              h: '✓',
              w: 36,
              r: (d: any) => (d.sentToCarrierAt ? '' : <input type="checkbox" style={{ width: 'auto' }} checked={picked.has(d.id)} onChange={() => toggle(d.id)} />),
            },
            {
              h: 'Documento',
              r: (d: any) => (
                <Link to={`/vendas/documentos/${d.id}`}>
                  <strong>{d.fullNumber}</strong>
                </Link>
              ),
            },
            { h: 'Data', r: (d: any) => dmy(d.date) },
            { h: 'Destinatário', r: (d: any) => d.customerName + (d.siteName ? ` · ${d.siteName}` : '') },
            { h: 'Descarga', r: (d: any) => [d.shipTo?.postalCode, d.shipTo?.city].filter(Boolean).join(' ') },
            { h: 'Peso', num: true, r: (d: any) => (Number(d.weightKg) ? `${Math.round(Number(d.weightKg))} kg` : '') },
            { h: 'Código AT', r: (d: any) => d.atDocCodeId || <span className="muted">—</span> },
            { h: 'N.º expedição', r: (d: any) => d.trackingNumber || <span className="muted">—</span> },
            { h: 'Enviada', r: (d: any) => (d.sentToCarrierAt ? dmyhm(d.sentToCarrierAt) : <Badge color="orange" label="Por enviar" />) },
            { h: 'Estado', r: (d: any) => <Badge value={d.deliveryStatus} label={DELIVERY[d.deliveryStatus] ?? '—'} /> },
          ]}
        />
      </div>
      <div className="card mt">
        <h3>Como funciona com um operador logístico</h3>
        <ol className="small">
          <li>
            As guias (e faturas com saída de mercadoria) atribuídas ao operador aparecem aqui como «por enviar». A atribuição é automática se o armazém de saída for gerido pelo
            operador.
          </li>
          <li>
            «Enviar» gera um ficheiro CSV (uma linha por artigo, com documento, código AT, ATCUD, destinatário, morada de descarga, quantidades e pesos) que o operador importa no
            sistema dele. Envie-o por email ou pelo portal do operador.
          </li>
          <li>
            O operador devolve um ficheiro com as colunas <b>Documento; Estado; Seguimento; Data; Observações</b> (aceitam-se variações dos nomes). «Importar estados» atualiza a
            entrega (em trânsito, entregue, não entregue) e o n.º de expedição de cada documento.
          </li>
          <li>Na guia fica impresso o nome e o NIF do transportador. A comunicação à AT continua a ser feita pelo programa, antes do início do transporte.</li>
        </ol>
      </div>
    </>
  );
}
