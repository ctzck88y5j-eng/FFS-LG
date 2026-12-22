import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, DataTable, Field, Loading, useAction } from '../../components/ui';
import { get, openFile, post } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { today } from '../../lib/format';
import { FinHead } from './common';

type S = Record<string, any>;

/** Certificação do programa na AT: estado, verificações, SAF-T e documentos de teste */
export function Certification() {
  const qc = useQueryClient();
  const { can, reload, selectCompany } = useAuth();
  const { run, busy } = useAction();
  const { data } = useQuery<S>({ queryKey: ['certification'], queryFn: () => get('/certification/status') });
  const month = today().slice(0, 8);
  const [from, setFrom] = useState(`${month}01`);
  const [to, setTo] = useState(today());
  const [saft, setSaft] = useState<S | null>(null);
  const [nif, setNif] = useState('');
  const [kit, setKit] = useState<S | null>(null);
  if (!data) return <Loading />;
  const okAll = data.checks.every((c: S) => c.ok);
  return (
    <>
      <FinHead
        title="🏅 Certificação AT"
        sub="Requisitos técnicos do programa de faturação (Portaria n.º 363/2010 e Despacho n.º 8632/2014) e preparação do pedido de certificação"
      >
        <button className="btn" onClick={() => run(() => openFile('/certification/public-key', 'chave_publica.pem'))}>
          🔑 Chave pública
        </button>
      </FinHead>
      {data.company.isSandbox && <div className="alert warn">Está na empresa de testes (formação): mude para a empresa real ou para a empresa de certificação.</div>}

      <h3>Estado</h3>
      <div className={`alert ${okAll ? 'success' : 'info'}`}>
        {okAll ? 'Todos os pontos estão cumpridos.' : 'Pontos por resolver antes de pedir a certificação ou de passar a produção:'}
      </div>
      <DataTable
        rows={data.checks}
        noExport
        columns={[
          { h: '', r: (c: S) => (c.ok ? '✅' : '⚠️') },
          { h: 'Verificação', r: (c: S) => <strong>{c.label}</strong> },
          { h: 'Situação', r: (c: S) => c.detail },
          { h: 'Como resolver', r: (c: S) => (c.ok ? '' : <span className="small muted">{c.fix}</span>) },
        ]}
      />

      <h3 className="mt">SAF-T (PT)</h3>
      <div className="row" style={{ alignItems: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
        <Field label="De">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Até">
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <button
          className="btn primary"
          disabled={busy || data.company.isSandbox}
          onClick={() => run(async () => setSaft(await get(`/certification/saft-validate?from=${from}&to=${to}`)))}
        >
          ✔️ Validar contra o XSD da AT
        </button>
        <button className="btn" disabled={busy || data.company.isSandbox} onClick={() => run(() => openFile(`/saft?from=${from}&to=${to}`))}>
          ⤓ Exportar SAF-T
        </button>
      </div>
      {saft && (
        <div className={`alert ${saft.valid ? 'success' : 'error'} mt`}>
          {saft.valid ? (
            <>
              ✅ <strong>{saft.filename}</strong> é válido segundo o esquema SAF-T (PT) 1.04_01 ({Math.round(saft.size / 1024)} KB).
            </>
          ) : (
            <>
              ❌ <strong>{saft.filename}</strong> tem {saft.errors.length} erro(s):
              <ul>
                {saft.errors.map((e: S, i: number) => (
                  <li key={i}>
                    {e.line ? `linha ${e.line}: ` : ''}
                    {e.message}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      <p className="muted small">Depois desta validação, confirme o ficheiro também no validador do Portal das Finanças.</p>

      <h3 className="mt">Cadeia de assinaturas</h3>
      <DataTable
        rows={data.chain}
        empty="Ainda não há documentos emitidos."
        noExport
        columns={[
          { h: 'Série', r: (c: S) => <strong>{c.series}</strong> },
          { h: 'Documentos', r: (c: S) => c.documents, num: true },
          { h: 'Assinaturas válidas', r: (c: S) => c.ok, num: true },
          { h: 'Resultado', r: (c: S) => (c.broken ? <Badge color="red" label={`Quebra em ${c.broken}`} /> : <Badge color="green" label="Íntegra" />) },
        ]}
      />

      <h3 className="mt">Documentos de teste para o pedido</h3>
      {!data.company.certTest ? (
        <>
          <p>
            Os documentos de teste emitem-se numa empresa própria (os documentos são reais, assinados e entram no SAF-T; não use a empresa de testes, que é de formação). Indique o
            NIF a usar (normalmente o do produtor do software).
          </p>
          {can('ADMIN') && (
            <div className="row" style={{ alignItems: 'flex-end', gap: 8 }}>
              <Field label="NIF da empresa de certificação">
                <input value={nif} maxLength={9} onChange={(e) => setNif(e.target.value.replace(/\D/g, ''))} />
              </Field>
              <button
                className="btn primary"
                disabled={busy || nif.length !== 9}
                onClick={() =>
                  run(async () => {
                    const c: S = await post('/certification/test-company', { taxId: nif });
                    await reload();
                    selectCompany(c.id);
                  }, 'Empresa de certificação criada')
                }
              >
                Criar e mudar para a empresa de certificação
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <p>Emite de uma vez os casos de teste habituais do pedido de certificação. Confirme a lista com a pedida pela AT na altura do pedido.</p>
          <div className="row" style={{ gap: 8 }}>
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  setKit(await post('/certification/test-kit', {}));
                  qc.invalidateQueries({ queryKey: ['certification'] });
                }, 'Documentos emitidos')
              }
            >
              🧾 Emitir documentos de teste
            </button>
            <button className="btn" disabled={busy} onClick={() => run(() => openFile('/certification/test-kit.pdf', 'documentos_teste_certificacao.pdf'))}>
              ⤓ PDF de todos os documentos (com 2.ª via)
            </button>
          </div>
          {kit && (
            <>
              <DataTable
                rows={kit.documents}
                noExport
                columns={[
                  { h: 'Caso', r: (d: S) => d.case },
                  { h: 'Documento', r: (d: S) => <strong>{d.number}</strong> },
                ]}
              />
              <p className="muted small">{kit.note}</p>
            </>
          )}
        </>
      )}

      <h3 className="mt">Pedido de certificação (pelo produtor do software)</h3>
      <ol>
        <li>Gerar a chave privada definitiva (RSA 1024 bits), guardá-la como segredo no servidor e descarregar a chave pública (botão acima).</li>
        <li>Na empresa de certificação: comunicar as séries, emitir os documentos de teste, descarregar o PDF e exportar o SAF-T do período (validado).</li>
        <li>No Portal das Finanças, submeter a declaração Modelo 24 (pedido de certificação de programa de faturação) com a chave pública, o SAF-T e os documentos de teste.</li>
        <li>Para os webservices: aderir como produtor de software e pedir o certificado de comunicação (CSR); testar no ambiente de testes da AT.</li>
        <li>Depois de certificado: indicar o n.º de certificado (AT_CERTIFICATE_NUMBER) e ligar o modo fiscal estrito.</li>
      </ol>
      <p className="muted small">Confirme os passos e a lista de documentos de teste no Portal das Finanças: os formulários e os requisitos podem ter mudado.</p>

      <h3 className="mt">Requisitos técnicos cumpridos pelo programa</h3>
      <DataTable
        rows={data.requirements}
        noExport
        columns={[
          { h: 'Área', r: (r: S) => r.area },
          { h: 'Requisito', r: (r: S) => <strong>{r.item}</strong> },
          { h: 'Como está cumprido', r: (r: S) => <span className="small">{r.how}</span> },
        ]}
      />
    </>
  );
}
