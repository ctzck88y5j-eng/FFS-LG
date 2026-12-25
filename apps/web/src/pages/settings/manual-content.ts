/**
 * Conteúdo do manual de instruções do To Mate, organizado por módulos.
 * Cada bloco é um parágrafo (texto), uma lista de passos, uma lista simples, uma dica, um aviso ou um caminho do menu.
 */
export type ManualBlock = string | { steps: string[] } | { items: string[] } | { tip: string } | { warn: string } | { path: string; to?: string };

export type ManualSection = { id: string; title: string; blocks: ManualBlock[] };
export type ManualModule = { id: string; icon: string; title: string; intro: string; sections: ManualSection[] };

export const MANUAL: ManualModule[] = [
  {
    id: 'inicio',
    icon: '🚀',
    title: 'Primeiros passos',
    intro:
      'O To Mate é um programa de gestão para empresas portuguesas: vendas e faturação certificada, compras, logística (armazém e transportes), recursos humanos, financeiro e análise de gestão. Este capítulo explica como entrar, navegar e preparar a empresa.',
    sections: [
      {
        id: 'entrar',
        title: 'Entrar no programa',
        blocks: [
          'Abra o endereço do programa no navegador (Safari, Chrome, Edge ou Firefox) e introduza o e-mail e a palavra-passe. O programa funciona em computador, tablet e telemóvel.',
          {
            steps: [
              'Introduza o e-mail e a palavra-passe.',
              'Escolha a empresa na caixa ao centro da barra superior, se tiver acesso a mais do que uma.',
              'Para sair, carregue em «Sair», à direita.',
            ],
          },
          { tip: 'No iPad ou iPhone pode usar «Partilhar › Adicionar ao ecrã principal» no Safari para abrir o programa como uma aplicação.' },
          {
            tip: 'Novos utilizadores entram por convite: em Configuração › Utilizadores › Convidar utilizador, indique o e-mail, a função e o perfil e envie a ligação gerada (copiar ou enviar por e-mail). A pessoa abre a ligação, cria a sua palavra-passe e entra já na empresa. A ligação vale 7 dias e só pode ser usada uma vez.',
          },
          {
            tip: 'Logótipo e aspeto dos documentos: em Configuração › Empresa importe o logótipo (PNG ou JPEG) e escolha o layout de impressão — Clássico, Moderno ou Simples (preto e branco) — e a cor de destaque. Aí define também os textos impressos: a data em que os bens foram colocados à disposição do cliente (art. 36.º, n.º 5, al. f) do CIVA), a informação de proteção de dados (RGPD) e um texto livre, como as condições de venda. «Pré-visualizar» mostra a última fatura com o layout escolhido.',
          },
          {
            tip: 'Administração da plataforma (só para o fornecedor do programa): o botão «🏢 Plataforma» cria empresas-cliente e gera o convite para o administrador de cada uma, define o limite de utilizadores, suspende ou reativa o acesso e guarda os dados do produtor do software (NIF e n.º do certificado da AT), que aparecem no SAF-T e no rodapé de todos os documentos.',
          },
        ],
      },
      {
        id: 'navegar',
        title: 'Menus e pesquisa',
        blocks: [
          'A barra superior tem os módulos: Executive, Vendas, Compras, Logística, Recursos humanos, Financeiro, Análise e Ferramentas. Cada módulo abre um menu com grupos e páginas.',
          {
            items: [
              '🔍 Procurar: pesquisa clientes, fornecedores, artigos e documentos a partir de qualquer página.',
              '⚙️ Configuração: dados da empresa, utilizadores, IVA, comunicação com a AT, importação e este manual.',
              'Os menus mostram apenas as páginas a que o seu perfil tem acesso.',
            ],
          },
          'Nas listas pode ordenar pelas colunas, filtrar e exportar para Excel. Nos formulários, os campos obrigatórios são assinalados e os erros aparecem junto do botão de gravar.',
        ],
      },
      {
        id: 'empresa',
        title: 'Preparar a empresa',
        blocks: [
          'Antes de faturar, confirme os dados da empresa e a configuração fiscal.',
          {
            steps: [
              'Configuração › Empresa: nome, NIF, morada, capital social, conservatória, IBAN e logótipo. Estes dados saem em todos os documentos.',
              'Configuração › Taxas de IVA: confirme as taxas (normal, intermédia, reduzida e isenções com o motivo).',
              'Financeiro › Fiscalidade › Séries documentais e ATCUD: crie as séries do ano e comunique-as à AT.',
              'Configuração › Comunicação AT: indique o utilizador do Portal das Finanças para comunicação de faturas e guias.',
              'Configuração › Utilizadores: crie os utilizadores e atribua perfis.',
              'Importe clientes, fornecedores e artigos em Configuração › Importar / exportar.',
            ],
          },
          { path: 'Configuração › Empresa', to: '/configuracao?tab=empresa' },
        ],
      },
      {
        id: 'testes',
        title: 'Empresa de testes',
        blocks: [
          'A empresa de testes é uma cópia de demonstração, com dados fictícios, para aprender e experimentar sem afetar a empresa real. Os documentos emitidos nela usam séries de formação, não têm valor fiscal e não são comunicados à AT.',
          {
            steps: [
              'Ferramentas › Empresa de testes.',
              'Carregue em «Recriar» para voltar a ter os dados de demonstração.',
              'Escolha a empresa de testes na barra superior para trabalhar nela.',
            ],
          },
          { warn: 'Confirme sempre o nome da empresa na barra superior antes de emitir documentos.' },
          { path: 'Ferramentas › Empresa de testes', to: '/configuracao?tab=testes' },
        ],
      },
      {
        id: 'perfis',
        title: 'Utilizadores, perfis e permissões',
        blocks: [
          'Cada utilizador tem um papel (utilizador, gestor ou administrador) e pode ter um perfil de permissões que define, módulo a módulo, o que pode ver e alterar.',
          {
            items: [
              'Utilizador: emite e consulta documentos do dia a dia.',
              'Gestor: aprova, anula, altera configurações e vê margens e custos.',
              'Administrador: gere utilizadores, perfis e reabertura de processos fechados.',
            ],
          },
          'Todas as ações relevantes (emissão, anulação, impressão, alteração de dados) ficam no Registo de atividade.',
          { path: 'Configuração › Perfis e permissões', to: '/configuracao?tab=perfis' },
        ],
      },
    ],
  },
  {
    id: 'executive',
    icon: '🗼',
    title: 'Executive',
    intro:
      'O Executive (Enterprise Performance Management) reúne a visão de gestão de topo: indicadores, resultados, orçamentos, estratégia, riscos e investimentos, calculados a partir dos dados de todos os módulos.',
    sections: [
      {
        id: 'dash',
        title: 'Executive Dashboard',
        blocks: [
          'A Visão global mostra vendas, margem, resultados, tesouraria, dívida de clientes e fornecedores e alertas. Os Indicadores estratégicos comparam com o período anterior e com os objetivos. O Executive Scorecard junta os KPIs por perspetiva (financeira, clientes, processos, pessoas).',
          'Os Alertas críticos assinalam desvios: margens abaixo do mínimo, clientes acima do limite de crédito, ruturas de stock, tesouraria prevista negativa, entre outros.',
          { path: 'Executive › Executive Dashboard › Visão global da empresa', to: '/executive/dash/global' },
        ],
      },
      {
        id: 'estrategia',
        title: 'Planeamento estratégico',
        blocks: [
          'Registe o plano estratégico, os objetivos da empresa e os KPIs/OKRs com metas. O Balanced Scorecard organiza os objetivos nas quatro perspetivas e os Planos de ação atribuem responsáveis e prazos. A Análise SWOT fica registada para revisão periódica.',
          { steps: ['Crie os objetivos em Objetivos empresariais.', 'Associe KPIs com meta e periodicidade.', 'Acompanhe o grau de cumprimento no Scorecard.'] },
        ],
      },
      {
        id: 'financeira',
        title: 'Performance financeira e orçamentos',
        blocks: [
          'Demonstração de resultados, Balanço, EBITDA/EBIT, Cash flow, rentabilidade (ROE, ROA, ROIC), endividamento e liquidez são calculados a partir da contabilidade do programa.',
          'Em Orçamentos e previsões define o orçamento anual e departamental, compara real com orçamentado, faz rolling forecast e simula cenários (por exemplo, menos 10% de vendas ou aumento de custos).',
          { tip: 'As Análises EPM (EVA, DSCR, ROIC e outras) explicam a fórmula de cada indicador ao passar o rato ou tocar no valor.' },
        ],
      },
      {
        id: 'organizacao',
        title: 'Gestão empresarial, investimentos e riscos',
        blocks: [
          'Registe empresas do grupo e participações, estabelecimentos, unidades de negócio e centros de responsabilidade. Em Patrimónios e investimentos acompanhe projetos de investimento, CAPEX/OPEX, ROI e período de recuperação. A Gestão de riscos mantém a matriz de riscos financeiros, comerciais, operacionais, de fornecedores e tecnológicos.',
        ],
      },
    ],
  },
  {
    id: 'vendas',
    icon: '🧾',
    title: 'Vendas',
    intro:
      'O módulo de Vendas cobre clientes, CRM, preços, encomendas, faturação certificada, recibos, expedição e devoluções. Os documentos emitidos atualizam automaticamente o stock, a conta corrente, a tesouraria, a contabilidade e a comunicação à AT.',
    sections: [
      {
        id: 'clientes',
        title: 'Clientes',
        blocks: [
          'A Ficha de cliente (360°) reúne dados fiscais, moradas e estabelecimentos de entrega, condições de pagamento, limite de crédito, tabela de preços, vendedor, histórico de documentos, conta corrente e oportunidades.',
          {
            steps: [
              'Vendas › Clientes › Ficha de cliente › Novo.',
              'Introduza o NIF: o programa valida-o e, quando possível, preenche os dados. Para clientes da UE pode validar o número de IVA no VIES.',
              'Defina condições de pagamento, limite de crédito e desconto.',
              'Grave.',
            ],
          },
          {
            tip: 'Estabelecimentos e vendedores: um cliente (um NIF) pode ter vários estabelecimentos, cada um com o seu vendedor (por exemplo, a loja de Lisboa com o vendedor X e a de Setúbal com o vendedor Y). O vendedor da ficha do cliente é o vendedor por omissão; no separador Estabelecimentos escolha o vendedor de cada um. Ao faturar para um estabelecimento, o documento fica com o vendedor desse estabelecimento, e é por ele que contam as comissões, os objetivos, as carteiras (Vendas › Equipa comercial › Carteiras, uma linha por estabelecimento), a agenda de visitas, os pendentes e as análises de vendas.',
          },
          {
            tip: 'Moradas nos documentos: no cabeçalho da fatura, nota de crédito e nota de débito aparece a morada fiscal da sede do cliente (a do NIF) e, logo por baixo, o estabelecimento com a morada de entrega.',
          },
          {
            tip: 'Cliente que paga a mais (ex.: fatura de 64 € paga com transferência de 80 €): no recibo, deixe «A liquidar» 64 € e escreva 80 € em «Valor recebido». O recibo liquida a fatura de 64 € e os 16 € a mais ficam como crédito do cliente na conta corrente (saldo credor, sem IVA, porque não correspondem a nenhuma venda). A tesouraria regista a entrada de 80 € e o recibo impresso mostra o valor recebido e o valor a crédito. Esse crédito é descontado no recibo seguinte do cliente (compensação de saldos, «CS» no SAF-T) ou devolvido em Conta corrente › Valores recebidos a mais › Devolver. Se o cliente pagou antecipadamente uma encomenda concreta, emita antes uma fatura de adiantamento, com IVA (art. 8.º, n.º 2, do CIVA). O consumidor final sem NIF não pode ficar com valores a crédito.',
          },
          {
            tip: 'Para vendas a consumidor final sem NIF use o cliente «Consumidor final». O NIF do particular é colocado sempre que ele o pedir; acima de 1000 € a fatura tem de identificar o cliente (nome, morada e NIF). A fatura simplificada só pode ser usada até 1000 € em vendas a particulares e até 100 € nas restantes.',
          },
        ],
      },
      {
        id: 'documentos',
        title: 'Tipos de documentos de venda',
        blocks: [
          {
            items: [
              'OR · Orçamento: proposta de preço; pode converter-se em encomenda ou fatura.',
              'NE · Nota de encomenda: reserva stock e segue para preparação (picking).',
              'FT · Fatura: venda a prazo; fica em aberto na conta corrente do cliente.',
              'FS · Fatura simplificada: venda a consumidor final dentro dos limites legais.',
              'FR · Fatura-recibo: venda paga no momento.',
              'NC · Nota de crédito: devoluções, descontos e correções a uma fatura.',
              'ND · Nota de débito: valores acrescentados a uma fatura.',
              'GT, GR, GA, GD · Guias de transporte, remessa, movimentação de ativos e devolução.',
              'RC · Recibo: quitação de faturas pagas.',
            ],
          },
          'Em Vendas › Configurações › Tipos de documentos escolhe quais estão disponíveis e quantas cópias sai cada impressão.',
          { path: 'Vendas › Configurações › Tipos de documentos', to: '/vendas/configuracoes/tipos' },
        ],
      },
      {
        id: 'emitir',
        title: 'Emitir um documento',
        blocks: [
          {
            steps: [
              'Escolha o tipo (por exemplo, Vendas › Encomendas › Nova encomenda, ou Faturação › Faturas › Novo).',
              'Selecione o cliente; o programa traz as condições, a tabela de preços e o estabelecimento de entrega.',
              'Adicione as linhas: artigo (por código, nome ou leitura do código de barras), quantidade, preço e desconto. A taxa de IVA vem do artigo e pode ser ajustada com o motivo de isenção.',
              'Confira os totais e a série; carregue em «Emitir».',
              'Imprima ou envie por e-mail o PDF.',
            ],
          },
          'Para faturar uma encomenda, guia ou orçamento, abra o documento de origem e use «Converter em…»: as linhas e quantidades pendentes passam para o novo documento e o documento de origem fica satisfeito.',
          {
            warn: 'Depois de emitido, um documento certificado não pode ser alterado nem apagado. Corrige-se com nota de crédito ou de débito, ou anula-se (ver capítulo Obrigações fiscais).',
          },
        ],
      },
      {
        id: 'imprimir',
        title: 'Impressão, cópias e 2.ª via',
        blocks: [
          'Cada documento sai com o número de cópias definido para o tipo: Original, Duplicado, Triplicado (e Quadruplicado, se configurado). As guias saem por omissão em triplicado.',
          'A primeira impressão é a original. Qualquer reimpressão de um documento certificado sai com a menção «2.ª via» em todas as cópias, e fica registada no Registo de atividade com o utilizador e a hora.',
          { tip: 'Na ficha do documento vê quantas vezes foi impresso; o botão passa a dizer «Imprimir 2.ª via».' },
        ],
      },
      {
        id: 'recibos',
        title: 'Recibos e conta corrente',
        blocks: [
          'Quando o cliente paga uma fatura, emita um recibo em Vendas › Recibos › Novo: selecione o cliente, as faturas a liquidar (total ou parcialmente), o meio de pagamento e a conta de tesouraria. O recibo atualiza a conta corrente, a tesouraria e a contabilidade.',
          { path: 'Financeiro › Contas a receber › Contas correntes de clientes', to: '/financeiro/receber/conta-corrente' },
        ],
      },
      {
        id: 'crm',
        title: 'CRM, preços e equipa comercial',
        blocks: [
          'O CRM regista clientes potenciais, oportunidades com valor e probabilidade, pipeline por fase, agenda de visitas e contactos. Em Preços e condições comerciais mantém tabelas de preços, preços por cliente, descontos, campanhas, contratos e rappel.',
          'A Equipa comercial tem vendedores, carteiras, territórios, objetivos individuais e comissões, calculadas sobre vendas ou margem.',
        ],
      },
      {
        id: 'devolucoes',
        title: 'Expedição, devoluções e reclamações',
        blocks: [
          'Entregas pendentes, planeamento de distribuição e estado das entregas ligam-se à Logística (picking, guias e TMS). As devoluções de clientes geram nota de crédito com devolução ao stock; reclamações e não conformidades ficam registadas com o seguimento.',
        ],
      },
    ],
  },
  {
    id: 'compras',
    icon: '🛍️',
    title: 'Compras',
    intro:
      'O módulo de Compras gere fornecedores, planeamento, cotações, encomendas, receção de mercadoria, faturas de fornecedores, pagamentos e devoluções, com aprovações e controlo.',
    sections: [
      {
        id: 'fornecedores',
        title: 'Fornecedores e parceiros',
        blocks: [
          'A Ficha de fornecedor tem dados fiscais, condições de pagamento, IBAN, prazos de entrega, catálogo e tabelas de preços e avaliação. Os Parceiros são marcas ou entidades que comparticipam ofertas e reposições.',
          { path: 'Compras › Fornecedores › Ficha de fornecedor', to: '/compras/fornecedores' },
        ],
      },
      {
        id: 'ciclo',
        title: 'Ciclo de compra',
        blocks: [
          {
            steps: [
              'Planeamento › Sugestões de encomenda propõe quantidades com base no stock mínimo, consumo e encomendas em curso.',
              'Crie a encomenda a fornecedor (ECF). Se exceder o limite de autorização, fica a aguardar aprovação.',
              'Na chegada da mercadoria registe a receção (VGR) ou, no armazém, a receção WMS com conferência.',
              'Registe a fatura do fornecedor (VFT) a partir da encomenda ou da receção: o stock entra (se ainda não entrou) e o custo do artigo é atualizado.',
              'Pague em Compras › Pagamentos ou Financeiro › Contas a pagar › Pagamentos.',
            ],
          },
          'A Conferência de faturas compara quantidades e preços da fatura com a encomenda e a receção e assinala diferenças.',
          { tip: 'Pode ler uma fatura de fornecedor em PDF ou fotografia: o programa preenche fornecedor, número, datas e linhas para confirmar.' },
        ],
      },
      {
        id: 'documentos',
        title: 'Documentos de compra',
        blocks: [
          {
            items: [
              'ECF · Encomenda a fornecedor',
              'VGR · Receção de mercadoria',
              'VFT · Fatura de fornecedor',
              'VFR · Fatura-recibo de fornecedor',
              'VND · Nota de débito de fornecedor',
              'VNC · Nota de crédito de fornecedor',
              'VDF · Devolução a fornecedor',
            ],
          },
          'Os documentos de fornecedores são registos internos: não são assinados pelo programa, porque são emitidos pelo fornecedor.',
        ],
      },
      {
        id: 'negociacao',
        title: 'Cotações, contratos e aprovações',
        blocks: [
          'Envie pedidos de cotação a vários fornecedores, compare as propostas lado a lado e adjudique. Os contratos e acordos registam preços, rappel e incentivos. Em Aprovações e controlo define limites por utilizador e consulta a auditoria de compras.',
        ],
      },
    ],
  },
  {
    id: 'logistica',
    icon: '📦',
    title: 'Logística (WMS e stocks)',
    intro:
      'A Logística trata artigos, armazéns e localizações, receção, arrumação, stocks, inventários, picking, embalagem e expedição. O stock é atualizado em tempo real pelos documentos de venda e compra.',
    sections: [
      {
        id: 'artigos',
        title: 'Artigos',
        blocks: [
          'A Ficha de artigos tem código, descrição, família, marca, unidade, taxa de IVA, preços, custo, códigos de barras, peso, dimensões, lotes ou números de série, stock mínimo e máximo e parâmetros logísticos.',
          {
            steps: [
              'Logística › Artigos › Ficha de artigos › Novo.',
              'Indique o tipo (mercadoria, serviço, outro) e se controla stock.',
              'Preencha preço de venda, IVA, unidade e código de barras.',
              'Para vinhos e outros produtos com colheita, ative lotes.',
            ],
          },
          { path: 'Logística › Artigos › Ficha de artigos', to: '/artigos' },
        ],
      },
      {
        id: 'armazens',
        title: 'Armazéns, zonas e posições',
        blocks: [
          'Crie os armazéns e, dentro de cada um, zonas, corredores, estantes e posições. O mapa do armazém mostra a ocupação; o slotting sugere a melhor posição para cada artigo segundo a rotação.',
        ],
      },
      {
        id: 'inbound',
        title: 'Receção e arrumação',
        blocks: [
          {
            steps: [
              'Receções previstas mostra as encomendas a fornecedores por receber.',
              'Ao chegar a viatura, registe a chegada e o cais.',
              'Confira as quantidades (por leitura de código de barras) e o controlo de qualidade.',
              'Confirme a receção: o stock entra no armazém.',
              'Arrume nas posições sugeridas (putaway).',
            ],
          },
          'O cross-docking envia diretamente para expedição a mercadoria que já tem encomenda de cliente.',
        ],
      },
      {
        id: 'stocks',
        title: 'Stocks e movimentos',
        blocks: [
          'Stock em tempo real mostra quantidade, reservado (encomendas), disponível, em trânsito e bloqueado. Saldos e movimentos mostra cada entrada e saída com o documento de origem.',
          {
            items: [
              'Transferências entre armazéns: saída de um e entrada no outro, com guia de movimentação se necessário.',
              'Movimentos e ajustamentos: quebras, ofertas e acertos com motivo.',
              'Mínimos, máximos e segurança: geram sugestões de compra e reposição.',
              'FIFO / FEFO: rastreabilidade por lote e validade.',
            ],
          },
        ],
      },
      {
        id: 'inventarios',
        title: 'Inventários',
        blocks: [
          {
            steps: [
              'Crie a contagem (geral ou rotativa, por família, corredor ou artigos).',
              'Imprima a folha ou conte no tablet; a contagem pode ser cega.',
              'Introduza as quantidades contadas e o motivo das diferenças.',
              'Feche a contagem: o stock é acertado e as quebras aparecem no mapa de perdas.',
            ],
          },
          { warn: 'Até 31 de janeiro deve comunicar à AT o inventário a 31 de dezembro (empresas obrigadas). Use Análise › Relatórios AT.' },
        ],
      },
      {
        id: 'picking',
        title: 'Picking, embalagem e expedição',
        blocks: [
          {
            steps: [
              'Encomendas para preparar lista as notas de encomenda pendentes.',
              'Agrupe em lotes ou ondas e gere folhas de picking com o percurso otimizado.',
              'O operador recolhe e confirma as quantidades.',
              'Na embalagem confere, cria volumes e paletes e imprime etiquetas.',
              'Na expedição confirma a carga, emite a guia ou fatura e despacha.',
            ],
          },
          'O peso e o volume da carga são comparados com a capacidade da viatura escolhida.',
        ],
      },
      {
        id: 'inversa',
        title: 'Logística inversa, recursos e parque',
        blocks: [
          'Trate devoluções de clientes e a fornecedores, danificados, quebras e abates. Em Recursos e produtividade organize operadores, tarefas e turnos. O Parque (YMS) controla entradas e saídas de viaturas e a ocupação dos cais.',
        ],
      },
    ],
  },
  {
    id: 'tms',
    icon: '🚚',
    title: 'Transportes (TMS)',
    intro:
      'O TMS, dentro de Logística, planeia e acompanha o transporte: ordens de transporte, rotas, frota, motoristas, transportadores externos, cargas, dispatch, tracking e comprovativos de entrega.',
    sections: [
      {
        id: 'ordens',
        title: 'Ordens de transporte',
        blocks: [
          'As ordens de transporte nascem das guias e faturas com entrega, das recolhas em fornecedores ou das transferências entre armazéns. Em Pedidos de transporte pode importar os documentos candidatos.',
          { path: 'Logística › TMS › Ordens de transporte', to: '/logistica/tms/ordens' },
        ],
      },
      {
        id: 'planeamento',
        title: 'Planeamento e viagens',
        blocks: [
          {
            steps: [
              'Planeamento diário: crie a viagem do dia com viatura, motorista e armazém de partida.',
              'Adicione as ordens; a otimização automática ordena as paragens e respeita janelas horárias.',
              'Verifique peso, volume e paletes face à capacidade da viatura.',
              'Carregue e inicie a viagem: a viatura passa a «em utilização».',
              'Em cada entrega registe o comprovativo (assinatura, foto, ocorrências).',
              'Termine a viagem: a viatura volta a «disponível».',
            ],
          },
          'A entrega registada no TMS atualiza o estado da guia ou fatura nas Vendas.',
        ],
      },
      {
        id: 'frota',
        title: 'Frota e motoristas',
        blocks: [
          'A Frota guarda viaturas com matrícula, tipo, capacidade, quilometragem, combustível, manutenção, inspeções, seguros e pneus. Os motoristas têm carta, CAM, disponibilidade, tempos de condução e descanso e desempenho.',
          { warn: 'O programa alerta quando a inspeção, o seguro ou a carta estão a caducar.' },
        ],
      },
      {
        id: 'externos',
        title: 'Transportadores e operadores logísticos',
        blocks: [
          'Registe transportadores externos com contratos e tarifas, peça cotações, compare e avalie. As guias entregues a um operador logístico identificam o transportador e a matrícula da viatura, como exige a AT.',
        ],
      },
    ],
  },
  {
    id: 'rh',
    icon: '👥',
    title: 'Recursos humanos',
    intro:
      'O módulo de Recursos humanos gere colaboradores, organização, recrutamento, tempos, férias e ausências, processamento salarial segundo a lei portuguesa, desempenho, formação e bem-estar.',
    sections: [
      {
        id: 'colaboradores',
        title: 'Colaboradores e contratos',
        blocks: [
          'O Employee 360° reúne dados pessoais, NIF, NISS, IBAN, situação familiar para IRS, contrato (tipo, início, termo, horário), categoria, vencimento, subsídios, documentos e histórico.',
          {
            steps: [
              'Recursos humanos › Colaboradores › Employee 360° › Novo.',
              'Preencha identificação e dados fiscais (estado civil, dependentes, deficiência).',
              'Registe o contrato e a remuneração.',
              'Comunique a admissão à Segurança Social (o programa lembra o prazo).',
            ],
          },
        ],
      },
      {
        id: 'tempos',
        title: 'Tempos, férias e ausências',
        blocks: [
          'Registe assiduidade, turnos, escalas e horas extraordinárias. Os pedidos de férias são aprovados pela chefia e aparecem no mapa de férias; os saldos são calculados pelo Código do Trabalho (22 dias úteis e regras do ano de admissão). Faltas e licenças entram no processamento com o efeito correto.',
        ],
      },
      {
        id: 'salarios',
        title: 'Processamento salarial',
        blocks: [
          {
            steps: [
              'Salários e benefícios › Processamento salarial › Novo (ano e mês).',
              'O programa calcula vencimento, subsídios, horas extra, faltas, retenção de IRS pelas tabelas em vigor, Segurança Social do trabalhador e da entidade patronal e FCT/FGCT.',
              'Ajuste prémios ou descontos pontuais em cada recibo.',
              'Feche o processamento.',
              'Pague: os movimentos saem da conta de tesouraria escolhida e são lançados na contabilidade.',
            ],
          },
          'Os recibos de vencimento podem ser impressos ou enviados ao colaborador. A Declaração Mensal de Remunerações e a declaração à Segurança Social obtêm-se a partir do processamento fechado.',
          { warn: 'Um processamento fechado só pode ser reaberto por um administrador.' },
        ],
      },
      {
        id: 'talento',
        title: 'Desempenho, formação e bem-estar',
        blocks: [
          'Defina objetivos, faça avaliações, planeie carreiras e sucessão. O plano de formação controla as 40 horas anuais obrigatórias por colaborador, competências e certificações. Bem-estar inclui satisfação, comunicação interna, reconhecimento e segurança e saúde no trabalho.',
        ],
      },
    ],
  },
  {
    id: 'financeiro',
    icon: '💶',
    title: 'Financeiro',
    intro:
      'O Financeiro reúne contabilidade (SNC), contas a receber e a pagar, tesouraria, fiscalidade, orçamentos, controlo de gestão, ativos e análises financeiras. A contabilidade é alimentada automaticamente pelos restantes módulos.',
    sections: [
      {
        id: 'contabilidade',
        title: 'Contabilidade',
        blocks: [
          'Cada documento de venda, compra, tesouraria e salários gera lançamentos segundo o plano de contas SNC (por exemplo, fatura: 211 Clientes a débito; 71 Vendas e 2433 IVA liquidado a crédito). Em Plano de contas e parâmetros ajusta as contas usadas.',
          {
            items: [
              'Lançamentos: lançamentos manuais (acréscimos, regularizações, abertura).',
              'Diários: lançamentos agrupados por documento.',
              'Balancetes, Balanço e Demonstração de resultados por período.',
              'SAF-T para o contabilista: ficheiro de contabilidade e faturação.',
            ],
          },
          { path: 'Financeiro › Contabilidade › Balancetes', to: '/financeiro/contabilidade/balancete' },
        ],
      },
      {
        id: 'receber',
        title: 'Contas a receber e a pagar',
        blocks: [
          'Contas correntes, faturas por liquidar, dívidas vencidas, antiguidade de saldos e limites de crédito. O encontro de contas compensa saldos de uma entidade que é cliente e fornecedor. Nas contas a pagar há calendário de pagamentos e compromissos.',
        ],
      },
      {
        id: 'tesouraria',
        title: 'Tesouraria',
        blocks: [
          'Crie as contas bancárias e de caixa. Recibos, pagamentos e salários movimentam-nas automaticamente; outros movimentos registam-se em Movimentos. Faça a reconciliação bancária com o extrato, acompanhe o cash flow, a previsão de tesouraria e os financiamentos (leasing, empréstimos).',
        ],
      },
      {
        id: 'fiscalidade',
        title: 'Fiscalidade',
        blocks: [
          'IVA e mapa de IVA por período e taxa, mapa recapitulativo (vendas intracomunitárias), IRC, retenções na fonte, impostos a pagar e calendário fiscal com as obrigações declarativas.',
          { path: 'Financeiro › Fiscalidade › IVA', to: '/financeiro/fiscal/iva' },
        ],
      },
      {
        id: 'series',
        title: 'Séries documentais e ATCUD',
        blocks: [
          'Cada documento fiscal pertence a uma série comunicada à AT, que devolve um código de validação. O ATCUD (código de validação + número) sai em cada documento e no código QR.',
          {
            steps: [
              'Gestão de séries: crie a série (por exemplo, 2027A) para cada tipo de documento.',
              'Comunicação de séries à AT: comunique; o código de validação fica registado.',
              'Numeração documental: acompanhe o último número e lacunas.',
              'Finalização de séries: no fim do ano ou ao deixar de usar, finalize a série na AT.',
              'Histórico de comunicações: todas as comunicações e respostas da AT.',
            ],
          },
          'As séries de formação (F) só existem na empresa de testes. As séries de recuperação (R) servem para registar documentos manuais ou de livros em duplicado emitidos quando o programa não estava disponível.',
          { path: 'Financeiro › Fiscalidade › Gestão de séries', to: '/financeiro/fiscal/series/gestao' },
        ],
      },
      {
        id: 'certificacao',
        title: 'Certificação AT',
        blocks: [
          'A página Certificação AT mostra o estado dos requisitos técnicos: assinatura digital, cadeia de assinaturas, séries comunicadas, ligação aos webservices, validação do SAF-T contra o XSD da AT e número de certificado. Permite criar uma empresa de certificação e emitir o conjunto de documentos de teste pedido pela AT.',
          { path: 'Financeiro › Fiscalidade › Certificação AT', to: '/financeiro/fiscal/certificacao' },
        ],
      },
      {
        id: 'gestao',
        title: 'Orçamentos, controlo de gestão e ativos',
        blocks: [
          'Orçamento anual e mensal, real vs. orçamentado e forecast, simulação de cenários. Controlo de gestão por centros de custo, departamentos e atividades. Ativos e património: imobilizado com depreciações pelas taxas legais, viaturas e equipamentos, leasing e renting, CAPEX.',
        ],
      },
    ],
  },
  {
    id: 'analise',
    icon: '📊',
    title: 'Análise e relatórios',
    intro: 'O menu Análise reúne painéis e análises de vendas, compras, stocks, CRM, logística e recursos humanos, além dos relatórios para a AT.',
    sections: [
      {
        id: 'analises',
        title: 'Análises',
        blocks: [
          'Cada análise tem filtros por período, cliente, fornecedor, família, marca, parceiro, vendedor ou armazém, gráficos de evolução, rankings e tabela de detalhe. Tudo pode ser exportado para Excel.',
          {
            items: [
              'Painel executivo: indicadores principais da empresa.',
              'Análise de vendas: vendas, margem, clientes e artigos, evolução por cliente.',
              'Análise de compras: custos, fornecedores e evolução de preços.',
              'Análise de stocks: valor, rotação, cobertura e stock parado.',
              'Reposições de parceiros: ofertas e comparticipações por parceiro.',
            ],
          },
        ],
      },
      {
        id: 'relatorios',
        title: 'Relatórios AT',
        blocks: [
          'Em Análise › Relatórios AT obtém o SAF-T (PT) de faturação mensal, o ficheiro de inventário anual e mapas de vendas.',
          { path: 'Análise › Relatórios AT', to: '/relatorios?tab=vendas' },
        ],
      },
    ],
  },
  {
    id: 'fiscal',
    icon: '🏛️',
    title: 'Obrigações fiscais e documentos certificados',
    intro:
      'O To Mate cumpre as regras de programas de faturação (Portaria n.º 363/2010, Despacho n.º 8632/2014 e legislação do ATCUD e QR code). Este capítulo resume o que o utilizador deve saber.',
    sections: [
      {
        id: 'assinatura',
        title: 'Assinatura, ATCUD e código QR',
        blocks: [
          'Cada documento emitido é assinado digitalmente e encadeado com o documento anterior da mesma série. O documento impresso mostra 4 caracteres da assinatura, a menção do programa certificado, o ATCUD e o código QR com os dados fiscais.',
          { warn: 'Não é possível alterar a data, o número ou os valores de um documento emitido. A cadeia de assinaturas é verificada e qualquer alteração fica detetada.' },
        ],
      },
      {
        id: 'anular',
        title: 'Anular e corrigir',
        blocks: [
          'Um documento emitido por engano pode ser anulado, com motivo, enquanto não tiver efeitos (pagamentos, documentos derivados). O documento anulado mantém-se na série, sai marcado como «Anulado» e é comunicado à AT. Se já houve efeitos, corrija com nota de crédito (diminuir) ou nota de débito (aumentar).',
        ],
      },
      {
        id: 'segunda-via',
        title: 'Segunda via',
        blocks: ['A reimpressão de um documento certificado sai sempre com «2.ª via». O número de impressões fica guardado e cada impressão fica no Registo de atividade.'],
      },
      {
        id: 'recuperacao',
        title: 'Documentos manuais e de recuperação',
        blocks: [
          'Se o programa não estiver disponível (falta de energia ou internet), emita documentos em impressos de tipografia autorizada ou num livro em duplicado. Quando o programa voltar, registe-os:',
          {
            steps: [
              'Use uma série de recuperação (tipo R) do mesmo tipo de documento.',
              'Emita o documento com a mesma data e valores do documento manual.',
              'Indique a referência do documento manual (série/número) e se é manual (M) ou duplicado (D).',
              'O documento sai com a menção «Cópia do documento original-…» e é comunicado à AT como recuperado.',
            ],
          },
        ],
      },
      {
        id: 'comunicacao',
        title: 'Comunicação à AT e SAF-T',
        blocks: [
          'As faturas comunicam-se à AT até ao dia 5 do mês seguinte (por webservice ou ficheiro SAF-T). As guias de transporte comunicam-se antes do início do transporte, e o código da AT sai na guia. O estado de cada comunicação vê-se em Configuração › Comunicação AT.',
          { tip: 'Antes de enviar um SAF-T, valide-o em Financeiro › Fiscalidade › Certificação AT › Validar contra o XSD da AT.' },
        ],
      },
      {
        id: 'conservacao',
        title: 'Conservação de documentos',
        blocks: [
          'Os documentos e registos devem ser conservados durante 10 anos. O programa guarda todos os documentos emitidos, as assinaturas e o registo de atividade; não há eliminação de documentos fiscais.',
        ],
      },
    ],
  },
  {
    id: 'configuracao',
    icon: '⚙️',
    title: 'Configuração e ferramentas',
    intro: 'Configurações gerais do programa e ferramentas de verificação.',
    sections: [
      {
        id: 'separadores',
        title: 'Separadores da Configuração',
        blocks: [
          {
            items: [
              'Empresa: dados da empresa que saem nos documentos.',
              'Aparência: tema de cores do programa.',
              'Taxas de IVA: taxas e motivos de isenção.',
              'Comunicação AT: credenciais, modo (tempo real ou manual) e estado das comunicações.',
              'Utilizadores e Perfis e permissões.',
              'Importar / exportar: clientes, fornecedores, artigos e stocks em CSV ou Excel.',
              'Registo de atividade: quem fez o quê e quando.',
              'Empresa de testes.',
              'Manual: este manual.',
            ],
          },
        ],
      },
      {
        id: 'importar',
        title: 'Importar dados',
        blocks: [
          {
            steps: [
              'Configuração › Importar / exportar.',
              'Descarregue o modelo do tipo de dados.',
              'Preencha no Excel ou Numbers e exporte como CSV.',
              'Envie o ficheiro, reveja a pré-visualização e confirme.',
            ],
          },
          { warn: 'Não é possível importar documentos fiscais de outros programas: os saldos iniciais entram como lançamentos de abertura e stock inicial.' },
        ],
      },
      {
        id: 'versao',
        title: 'Versão e atualizações',
        blocks: [
          'O programa é atualizado automaticamente sempre que há uma evolução: o servidor faz primeiro uma cópia de segurança, aplica a nova versão e as alterações à base de dados, e fica parado menos de um minuto. Não é preciso instalar nada nos computadores, tablets ou telemóveis: basta recarregar a página.',
          'A data e o código da versão instalada aparecem no topo de Configuração.',
          { tip: 'Se uma página parecer desatualizada depois de uma atualização, recarregue-a (no iPad: puxar a página para baixo ou carregar em ↻).' },
        ],
      },
      {
        id: 'correcoes',
        title: 'Verificação e correções',
        blocks: [
          'Ferramentas › Verificação e correções procura dados incompletos ou incoerentes (clientes sem NIF, artigos sem IVA, stocks negativos, séries por comunicar) e propõe a correção.',
        ],
      },
    ],
  },
  {
    id: 'faq',
    icon: '❓',
    title: 'Perguntas frequentes',
    intro: 'Respostas rápidas às dúvidas mais comuns.',
    sections: [
      {
        id: 'q1',
        title: 'Emiti uma fatura com um erro. O que faço?',
        blocks: [
          'Se ainda não teve pagamentos nem documentos derivados, anule-a com o motivo e emita uma nova. Caso contrário, emita uma nota de crédito pelo valor errado e, se necessário, uma nova fatura.',
        ],
      },
      {
        id: 'q2',
        title: 'Porque não consigo emitir documentos?',
        blocks: [
          {
            items: [
              'A série do tipo de documento não está comunicada à AT ou está finalizada.',
              'O cliente ultrapassou o limite de crédito ou está bloqueado.',
              'Não há stock disponível e a configuração não permite stock negativo.',
              'O seu perfil não tem permissão para esse tipo de documento.',
            ],
          },
        ],
      },
      {
        id: 'q3',
        title: 'O stock de um artigo não está certo.',
        blocks: ['Consulte Logística › Saldos e movimentos para ver cada entrada e saída e o documento de origem. Para acertar, faça uma contagem rotativa do artigo e feche-a.'],
      },
      {
        id: 'q4',
        title: 'Como envio os dados ao contabilista?',
        blocks: ['Em Financeiro › Contabilidade › SAF-T para o contabilista, escolha o período e descarregue o ficheiro. Pode também exportar balancetes e mapas para Excel.'],
      },
      {
        id: 'q5',
        title: 'Como imprimo este manual?',
        blocks: ['Use «Imprimir este módulo» para imprimir só o capítulo aberto, ou «Imprimir manual completo». Na janela de impressão pode escolher «Guardar como PDF».'],
      },
    ],
  },
];
