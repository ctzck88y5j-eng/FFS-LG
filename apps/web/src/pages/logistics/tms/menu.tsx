import type { ReactNode } from 'react';
import { Route } from 'react-router-dom';
import { lazyNamed } from '../../../lib/lazy';

const mD = () => import('./Dashboard');
const TmsTower = lazyNamed(mD, 'TmsTower');
const TmsOps = lazyNamed(mD, 'TmsOps');
const TmsKpis = lazyNamed(mD, 'TmsKpis');
const TmsAlertsPage = lazyNamed(mD, 'TmsAlertsPage');
const mO = () => import('./Orders');
const OrdersList = lazyNamed(mO, 'OrdersList');
const OrderView = lazyNamed(mO, 'OrderView');
const mP = () => import('./Planning');
const DailyPlan = lazyNamed(mP, 'DailyPlan');
const RouteOptimization = lazyNamed(mP, 'RouteOptimization');
const Consolidation = lazyNamed(mP, 'Consolidation');
const MultiStop = lazyNamed(mP, 'MultiStop');
const TimeWindows = lazyNamed(mP, 'TimeWindows');
const RouteSimulation = lazyNamed(mP, 'RouteSimulation');
const LoadPlanning = lazyNamed(mP, 'LoadPlanning');
const LoadConference = lazyNamed(mP, 'LoadConference');
const LoadByVehicle = lazyNamed(mP, 'LoadByVehicle');
const TripView = lazyNamed(mP, 'TripView');
const TripsList = lazyNamed(mP, 'TripsList');
const Assignments = lazyNamed(mP, 'Assignments');
const Replan = lazyNamed(mP, 'Replan');
const mF = () => import('./Fleet');
const Vehicles = lazyNamed(mF, 'Vehicles');
const Vehicle360 = lazyNamed(mF, 'Vehicle360');
const Availability = lazyNamed(mF, 'Availability');
const FleetCapacity = lazyNamed(mF, 'FleetCapacity');
const Mileage = lazyNamed(mF, 'Mileage');
const FuelEnergy = lazyNamed(mF, 'FuelEnergy');
const Maintenance = lazyNamed(mF, 'Maintenance');
const Compliance = lazyNamed(mF, 'Compliance');
const Tyres = lazyNamed(mF, 'Tyres');
const Drivers = lazyNamed(mF, 'Drivers');
const DriverShifts = lazyNamed(mF, 'DriverShifts');
const DrivingTimes = lazyNamed(mF, 'DrivingTimes');
const DriverPerformance = lazyNamed(mF, 'DriverPerformance');
const DriverDocs = lazyNamed(mF, 'DriverDocs');
const mC = () => import('./Carriers');
const CarriersList = lazyNamed(mC, 'CarriersList');
const Tariffs = lazyNamed(mC, 'Tariffs');
const Quotes = lazyNamed(mC, 'Quotes');
const CompareCarriers = lazyNamed(mC, 'CompareCarriers');
const Subcontract = lazyNamed(mC, 'Subcontract');
const CarrierEvaluation = lazyNamed(mC, 'CarrierEvaluation');
const CarrierInvoices = lazyNamed(mC, 'CarrierInvoices');
const CarrierInvoiceView = lazyNamed(mC, 'CarrierInvoiceView');
const Settlement = lazyNamed(mC, 'Settlement');
const mT = () => import('./Tracking');
const GpsTracking = lazyNamed(mT, 'GpsTracking');
const DeliveryStatus = lazyNamed(mT, 'DeliveryStatus');
const EtaPage = lazyNamed(mT, 'EtaPage');
const PathHistory = lazyNamed(mT, 'PathHistory');
const Geofencing = lazyNamed(mT, 'Geofencing');
const Deviations = lazyNamed(mT, 'Deviations');
const EPod = lazyNamed(mT, 'EPod');
const Proofs = lazyNamed(mT, 'Proofs');
const mI = () => import('./Intel');
const TransportCosts = lazyNamed(mI, 'TransportCosts');
const TollsFuel = lazyNamed(mI, 'TollsFuel');
const Sustainability = lazyNamed(mI, 'Sustainability');
const TransportIntel = lazyNamed(mI, 'TransportIntel');
const AiRoutes = lazyNamed(mI, 'AiRoutes');
const AiDelays = lazyNamed(mI, 'AiDelays');
const AiCosts = lazyNamed(mI, 'AiCosts');
const AiMaintenance = lazyNamed(mI, 'AiMaintenance');
const AiFleet = lazyNamed(mI, 'AiFleet');
const AiScenarios = lazyNamed(mI, 'AiScenarios');
const mS = () => import('./Settings');
const TmsSettings = lazyNamed(mS, 'TmsSettings');
const Zones = lazyNamed(mS, 'Zones');
const mW = () => import('./Packaging');
const PackagingBalance = lazyNamed(mW, 'PackagingBalance');

type Item = { path: string; label: string; element?: ReactNode; to?: string; role?: 'MANAGER' | 'ADMIN' };
type Group = { label: string; items: Item[] };
const M = 'MANAGER' as const;
const P = 'tms/';

/** Grupos do TMS dentro do menu Logística */
export const TMS: Group[] = [
  {
    label: '🚚 TMS · 📊 Dashboard',
    items: [
      { path: `${P}control-tower`, label: '🗼 Transport Control Tower', element: <TmsTower /> },
      { path: `${P}operacoes`, label: '⏱️ Operações em tempo real', element: <TmsOps /> },
      { path: `${P}indicadores`, label: '🎯 Indicadores', element: <TmsKpis /> },
      { path: `${P}alertas`, label: '🔔 Alertas e ocorrências', element: <TmsAlertsPage /> },
    ],
  },
  {
    label: '🚚 TMS · 📋 Ordens de transporte',
    items: [
      {
        path: `${P}ordens`,
        label: '📋 Pedidos de transporte',
        element: <OrdersList key="all" title="📋 Pedidos de transporte" sub="Todas as ordens: entregas, recolhas, transferências, devoluções e embalagens" showImport />,
      },
      {
        path: `${P}recolhas`,
        label: '🏭 Recolhas em fornecedores',
        element: (
          <OrdersList
            key="rec"
            title="🏭 Recolhas em fornecedores"
            sub="Mercadoria a ir buscar aos fornecedores (encomendas de compra)"
            kinds={['RECOLHA']}
            newKind="RECOLHA"
            showImport
          />
        ),
      },
      {
        path: `${P}entregas`,
        label: '📦 Entregas a clientes',
        element: <OrdersList key="ent" title="📦 Entregas a clientes" sub="Entregas a partir de guias e faturas" kinds={['ENTREGA']} showImport />,
      },
      {
        path: `${P}transferencias`,
        label: '🔄 Transferências entre armazéns',
        element: <OrdersList key="tr" title="🔄 Transferências entre armazéns" kinds={['TRANSFERENCIA']} newKind="TRANSFERENCIA" />,
      },
      {
        path: `${P}pendentes`,
        label: '⏳ Ordens pendentes',
        element: <OrdersList key="pend" title="⏳ Ordens pendentes" sub="Por planear numa viagem ou subcontratar" params={{ status: 'PENDENTE' }} showImport />,
      },
      {
        path: `${P}programadas`,
        label: '📅 Ordens programadas',
        element: <OrdersList key="prog" title="📅 Ordens programadas" sub="Já numa viagem, à espera de saída ou a caminho" params={{ status: 'PLANEADA,ATRIBUIDA,EXECUCAO' }} />,
      },
    ],
  },
  {
    label: '🚚 TMS · 🧠 Planeamento e otimização',
    items: [
      { path: `${P}planeamento`, label: '📅 Planeamento diário', element: <DailyPlan /> },
      { path: `${P}otimizacao`, label: '🧠 Otimização automática de rotas', element: <RouteOptimization /> },
      { path: `${P}consolidacao`, label: '🧩 Consolidação de cargas', element: <Consolidation /> },
      { path: `${P}multi-destino`, label: '🗺️ Planeamento multi-destino', element: <MultiStop /> },
      { path: `${P}janelas`, label: '🕘 Janelas horárias', element: <TimeWindows /> },
      { path: `${P}simulacao`, label: '🧪 Simulação de rotas', element: <RouteSimulation /> },
      { path: `${P}cargas`, label: '📦 Planeamento de cargas', element: <LoadPlanning key="lp" /> },
      {
        path: `${P}distribuicao-dinamica`,
        label: '🔀 Distribuição dinâmica',
        element: <Replan key="dd" title="🔀 Distribuição dinâmica" sub="Redistribua ordens entre viaturas ao longo do dia, conforme a carga, os atrasos e as novas encomendas" />,
      },
      { path: 'mapas', label: '🗺️ Mapas de entregas (rotas pelo Google)', to: '/logistica/mapas' },
    ],
  },
  {
    label: '🚚 TMS · 🚛 Gestão de frota',
    items: [
      { path: `${P}frota`, label: '🚛 Frota', element: <Vehicles /> },
      { path: `${P}viatura-360`, label: '🔭 Vehicle 360°', element: <Vehicle360 /> },
      { path: `${P}disponibilidade`, label: '📆 Disponibilidade', element: <Availability /> },
      { path: `${P}capacidade`, label: '📐 Capacidade', element: <FleetCapacity /> },
      { path: `${P}quilometragem`, label: '🛣️ Quilometragem', element: <Mileage /> },
      { path: `${P}combustivel`, label: '⛽ Combustível / energia', element: <FuelEnergy /> },
      { path: `${P}manutencao`, label: '🔧 Manutenção preventiva', element: <Maintenance /> },
      { path: `${P}documentacao`, label: '📋 Inspeções, seguros e documentação', element: <Compliance /> },
      { path: `${P}pneus`, label: '🛞 Gestão de pneus', element: <Tyres /> },
    ],
  },
  {
    label: '🚚 TMS · 🧑‍✈️ Motoristas',
    items: [
      { path: `${P}motoristas`, label: '🧑‍✈️ Ficha de motoristas', element: <Drivers /> },
      { path: `${P}horarios`, label: '🗓️ Disponibilidade e horários', element: <DriverShifts /> },
      { path: `${P}atribuicao-rotas`, label: '🧭 Atribuição de rotas', element: <Assignments key="dr" mode="driver" /> },
      { path: `${P}tempos-conducao`, label: '⏲️ Tempos de condução e descanso', element: <DrivingTimes /> },
      { path: `${P}desempenho-motoristas`, label: '🏅 Desempenho', element: <DriverPerformance /> },
      { path: `${P}formacao`, label: '🎓 Documentação e formação', element: <DriverDocs /> },
    ],
  },
  {
    label: '🚚 TMS · 🤝 Transportadores externos',
    items: [
      { path: `${P}transportadores`, label: '🤝 Ficha de transportadores', element: <CarriersList /> },
      { path: `${P}tarifas`, label: '📑 Contratos e tarifas', element: <Tariffs /> },
      { path: `${P}cotacoes`, label: '📨 Pedidos de cotação', element: <Quotes /> },
      { path: `${P}comparacao`, label: '⚖️ Comparação de transportadores', element: <CompareCarriers /> },
      { path: `${P}subcontratacao`, label: '🤝 Subcontratação', element: <Subcontract /> },
      { path: `${P}avaliacao`, label: '⭐ Avaliação de transportadores', element: <CarrierEvaluation /> },
      { path: 'operador', label: '🏬 Operadores logísticos', to: '/logistica/operador' },
    ],
  },
  {
    label: '🚚 TMS · 📦 Gestão de cargas',
    items: [
      { path: `${P}consolidacao-cargas`, label: '🧩 Consolidação', to: `/logistica/${P}consolidacao` },
      { path: `${P}distribuicao-viatura`, label: '🚛 Distribuição por viatura', element: <LoadByVehicle /> },
      { path: `${P}peso-volume`, label: '⚖️ Peso e volume', to: `/logistica/${P}cargas` },
      {
        path: `${P}paletes`,
        label: '🪵 Otimização de paletes',
        element: <LoadPlanning key="pal" title="🪵 Otimização de paletes" sub="Paletes por viatura face à capacidade; junte cargas de paletes incompletas na mesma viagem" />,
      },
      {
        path: `${P}sequencia-carga`,
        label: '🔢 Sequência de carregamento',
        element: (
          <LoadPlanning key="seq" title="🔢 Sequência de carregamento" sub="Ordem de carregamento de cada viatura: a última paragem entra primeiro, a primeira fica à porta" />
        ),
      },
      { path: `${P}conferencia-carga`, label: '✅ Conferência de carga', element: <LoadConference /> },
    ],
  },
  {
    label: '🚚 TMS · 🚦 Dispatch',
    items: [
      { path: `${P}rotas-hoje`, label: '🗓️ Rotas de hoje', element: <TripsList key="hoje" title="🗓️ Rotas de hoje" sub="Todas as viagens do dia" dated /> },
      { path: `${P}atribuicao-viaturas`, label: '🚛 Atribuição de viaturas', element: <Assignments key="v" mode="vehicle" /> },
      { path: `${P}atribuicao-motoristas`, label: '🧑‍✈️ Atribuição de motoristas', element: <Assignments key="d" mode="driver" /> },
      {
        path: `${P}saidas`,
        label: '🚦 Saídas programadas',
        element: (
          <TripsList
            key="saidas"
            title="🚦 Saídas programadas"
            sub="Viagens planeadas, atribuídas ou carregadas, à espera de sair"
            params={{ status: 'PLANEADA,ATRIBUIDA,CARREGADA' }}
          />
        ),
      },
      {
        path: `${P}em-execucao`,
        label: '🚚 Rotas em execução',
        element: <TripsList key="exec" title="🚚 Rotas em execução" sub="Viaturas na estrada agora" params={{ status: 'EXECUCAO' }} />,
      },
      { path: `${P}replaneamento`, label: '🔀 Replaneamento', element: <Replan key="rp" /> },
    ],
  },
  {
    label: '🚚 TMS · 🛰️ Tracking',
    items: [
      { path: `${P}gps`, label: '🛰️ Localização GPS', element: <GpsTracking /> },
      { path: `${P}estado-entregas`, label: '📦 Estado das entregas', element: <DeliveryStatus /> },
      { path: `${P}eta`, label: '⏰ ETA', element: <EtaPage /> },
      { path: `${P}percursos`, label: '🧭 Histórico de percursos', element: <PathHistory /> },
      { path: `${P}geofencing`, label: '📍 Geofencing', element: <Geofencing /> },
      { path: `${P}desvios`, label: '🚨 Alertas de desvios e atrasos', element: <Deviations /> },
      { path: 'entregas', label: '🚚 Guias em trânsito', to: '/logistica/entregas' },
    ],
  },
  {
    label: '🚚 TMS · ✍️ Comprovativos de entrega',
    items: [
      { path: `${P}epod`, label: '✍️ ePOD (motorista)', element: <EPod /> },
      {
        path: `${P}comprovativos`,
        label: '🧾 Comprovativos',
        element: (
          <Proofs
            key="all"
            title="🧾 Comprovativos de entrega"
            sub="Entregas com assinatura (✍️), fotografia (📷) e quem recebeu"
            params={{ status: 'ENTREGUE,PARCIAL,RECUSADA,FALHADA' }}
          />
        ),
      },
      {
        path: `${P}assinaturas`,
        label: '✍️ Assinatura digital',
        element: <Proofs key="sig" title="✍️ Assinatura digital" sub="Entregas assinadas no ecrã pelo cliente" params={{ status: 'ENTREGUE,PARCIAL' }} />,
      },
      {
        path: `${P}fotos`,
        label: '📷 Fotografia da entrega',
        element: <Proofs key="ph" title="📷 Fotografia da entrega" sub="Entregas com fotografia da mercadoria entregue" params={{ status: 'ENTREGUE,PARCIAL,RECUSADA' }} />,
      },
      {
        path: `${P}parciais`,
        label: '🟠 Entregas parciais',
        element: <Proofs key="pa" title="🟠 Entregas parciais" sub="Entregue só parte da mercadoria" params={{ status: 'PARCIAL' }} />,
      },
      {
        path: `${P}recusadas`,
        label: '⛔ Entregas recusadas',
        element: <Proofs key="re" title="⛔ Entregas recusadas" sub="O cliente recusou a mercadoria" params={{ status: 'RECUSADA' }} />,
      },
      {
        path: `${P}incidencias`,
        label: '⚠️ Incidências e danos',
        element: <Proofs key="in" title="⚠️ Incidências e danos" sub="Danos, faltas, moradas erradas, clientes ausentes e outras ocorrências" params={{ incident: '1' }} />,
      },
    ],
  },
  {
    label: '🚚 TMS · ↩️ Recolhas e devoluções',
    items: [
      {
        path: `${P}recolhas-programadas`,
        label: '🏭 Recolhas programadas',
        element: <OrdersList key="rp" title="🏭 Recolhas programadas" kinds={['RECOLHA', 'EMBALAGENS']} newKind="RECOLHA" params={{ open: '1' }} />,
      },
      {
        path: `${P}devolucoes`,
        label: '↩️ Devoluções de clientes',
        element: <OrdersList key="dv" title="↩️ Devoluções de clientes" sub="Recolha de mercadoria devolvida pelos clientes" kinds={['DEVOLUCAO']} newKind="DEVOLUCAO" />,
      },
      { path: `${P}embalagens`, label: '🪵 Embalagens e paletes', element: <PackagingBalance /> },
      {
        path: `${P}falhadas`,
        label: '❌ Entregas falhadas',
        element: <OrdersList key="fa" title="❌ Entregas falhadas" sub="Abra a ordem para criar a reentrega" params={{ status: 'FALHADA,RECUSADA' }} />,
      },
      {
        path: `${P}reentregas`,
        label: '🔁 Reentregas',
        element: <OrdersList key="rr" title="🔁 Reentregas" sub="Novas tentativas de entregas falhadas" filter={(o: any) => !!o.parentId} />,
      },
    ],
  },
  {
    label: '🚚 TMS · 💶 Custos e liquidação',
    items: [
      { path: `${P}custos-rota`, label: '🛣️ Custos por rota', element: <TransportCosts key="t" dim="byTrip" title="🛣️ Custos por rota" /> },
      { path: `${P}custos-viatura`, label: '🚛 Custos por viatura', element: <TransportCosts key="v" dim="byVehicle" title="🚛 Custos por viatura" /> },
      { path: `${P}custos-motorista`, label: '🧑‍✈️ Custos por motorista', element: <TransportCosts key="d" dim="byDriver" title="🧑‍✈️ Custos por motorista" /> },
      { path: `${P}custos-cliente`, label: '👥 Custos por cliente', element: <TransportCosts key="c" dim="byCustomer" title="👥 Custos por cliente" /> },
      { path: `${P}portagens-combustivel`, label: '⛽ Portagens e combustível', element: <TollsFuel /> },
      { path: `${P}faturas`, label: '🧾 Conferência de faturas', element: <CarrierInvoices /> },
      { path: `${P}liquidacao`, label: '💶 Liquidação a transportadores', element: <Settlement /> },
    ],
  },
  {
    label: '🚚 TMS · 🌍 Sustentabilidade',
    items: [
      { path: `${P}co2`, label: '🌍 Emissões de CO₂', element: <Sustainability key="co2" focus="co2" /> },
      { path: `${P}energia`, label: '🔋 Consumo energético', element: <Sustainability key="en" focus="energy" /> },
      { path: `${P}km-vazio`, label: '🚫 Km em vazio', element: <Sustainability key="em" focus="empty" /> },
      { path: `${P}eficiencia-carga`, label: '📦 Eficiência de carga', element: <Sustainability key="ld" focus="load" /> },
      { path: `${P}pegada-entrega`, label: '👣 Pegada por entrega', element: <Sustainability key="dl" focus="delivery" /> },
    ],
  },
  {
    label: '🚚 TMS · 💡 Transport Intelligence',
    items: [
      { path: `${P}analise-distribuicao`, label: '🗺️ Análise de distribuição', element: <TransportIntel key="d" view="distribution" /> },
      { path: `${P}rentabilidade-rotas`, label: '💰 Rentabilidade de rotas', element: <TransportIntel key="r" view="routes" /> },
      { path: `${P}rentabilidade-entregas`, label: '📦 Rentabilidade de entregas', element: <TransportIntel key="e" view="deliveries" /> },
      { path: `${P}desempenho-frota`, label: '🚛 Desempenho da frota', element: <TransportIntel key="f" view="fleet" /> },
      { path: `${P}desempenho-transportadores`, label: '🤝 Desempenho de transportadores', element: <TransportIntel key="c" view="carriers" /> },
      { path: `${P}nivel-servico`, label: '🎯 Nível de serviço', element: <TransportIntel key="s" view="service" /> },
    ],
  },
  {
    label: '🚚 TMS · 🤖 IA',
    items: [
      { path: `${P}ia/rotas`, label: '🧠 Otimização preditiva de rotas', element: <AiRoutes /> },
      { path: `${P}ia/atrasos`, label: '⏰ Previsão de atrasos', element: <AiDelays /> },
      { path: `${P}ia/custos`, label: '📈 Previsão de custos', element: <AiCosts /> },
      { path: `${P}ia/manutencao`, label: '🔧 Manutenção preditiva', element: <AiMaintenance /> },
      { path: `${P}ia/frota`, label: '📏 Dimensionamento da frota', element: <AiFleet /> },
      { path: `${P}ia/cenarios`, label: '🧪 Simulação de cenários', element: <AiScenarios /> },
    ],
  },
  {
    label: '🚚 TMS · ⚙️ Configurações',
    items: [
      { path: `${P}zonas`, label: '🗺️ Zonas de distribuição', element: <Zones /> },
      { path: `${P}calendario`, label: '📅 Calendários e restrições', element: <TmsSettings key="c" section="calendar" /> },
      { path: `${P}regras`, label: '📐 Regras de transporte', element: <TmsSettings key="r" section="rules" /> },
      { path: `${P}tarifarios`, label: '💶 Tarifários e custos', element: <TmsSettings key="t" section="costs" />, role: M },
      { path: `${P}automatismos`, label: '⚙️ Automatismos', element: <TmsSettings key="a" section="automations" /> },
      { path: `${P}auditoria`, label: '🔐 Permissões e auditoria', element: <TmsSettings key="d" section="audit" /> },
    ],
  },
];

/** Rotas de detalhe do TMS (sem entrada no menu) */
export function tmsDetailRoutes() {
  return [
    <Route key="tms-trip" path="logistica/tms/viagens/:id" element={<TripView />} />,
    <Route key="tms-order" path="logistica/tms/ordens/:id" element={<OrderView />} />,
    <Route key="tms-inv" path="logistica/tms/faturas/:id" element={<CarrierInvoiceView />} />,
    <Route key="tms-root" path="logistica/tms" element={<TmsTower />} />,
  ];
}
