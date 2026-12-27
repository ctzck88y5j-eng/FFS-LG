import { Empty, PageHead } from '../../components/ui';

/**
 * Extratores: ficheiros de dados enviados automaticamente aos parceiros (vendas, stocks, clientes, ...).
 * Os modelos de cada parceiro são acrescentados aqui à medida que forem definidos.
 */
export function Extractors() {
  return (
    <div className="page">
      <PageHead title="📤 Extratores" sub="Ficheiros enviados automaticamente aos parceiros" />
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Como vai funcionar</h3>
        <ul className="muted" style={{ lineHeight: 1.7, margin: 0, paddingLeft: 18 }}>
          <li>Cada extrator é um ficheiro com o formato pedido por um parceiro (por exemplo vendas por cliente e artigo, ou stocks).</li>
          <li>Define-se o parceiro, o período e a periodicidade (diária, semanal ou mensal).</li>
          <li>O programa gera o ficheiro e envia-o sozinho ao parceiro, e guarda o histórico de cada envio.</li>
        </ul>
      </div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Extratores configurados</h3>
        <Empty>Ainda não há extratores. Serão criados a partir dos modelos de ficheiro de cada parceiro.</Empty>
      </div>
    </div>
  );
}
