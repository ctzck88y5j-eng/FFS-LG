import type { ReactNode } from 'react';
import { Route } from 'react-router-dom';
import { PageHead } from '../../components/ui';
import { lazyNamed } from '../../lib/lazy';
import { TMS, tmsDetailRoutes } from './tms/menu';

const mFamilies = () => import('../../components/families');
const FamiliesTab = lazyNamed(mFamilies, 'FamiliesTab');
const BrandsCrud = lazyNamed(() => import('../Settings'), 'BrandsCrud');
const mStockCounts = () => import('../StockCounts');
const StockCountList = lazyNamed(mStockCounts, 'StockCountList');
const mDash = () => import('./Dashboard');
const ControlTower = lazyNamed(mDash, 'ControlTower');
const LiveOps = lazyNamed(mDash, 'LiveOps');
const WmsKpis = lazyNamed(mDash, 'WmsKpis');
const WmsAlertsPage = lazyNamed(mDash, 'WmsAlertsPage');
const mProd = () => import('./Products');
const Product360 = lazyNamed(mProd, 'Product360');
const LogisticCatalog = lazyNamed(mProd, 'LogisticCatalog');
const ScanBox = lazyNamed(mProd, 'ScanBox');
const Lots = lazyNamed(mProd, 'Lots');
const Serials = lazyNamed(mProd, 'Serials');
const mWh = () => import('./Warehouses');
const WmsWarehouses = lazyNamed(mWh, 'WmsWarehouses');
const Zones = lazyNamed(mWh, 'Zones');
const Bins = lazyNamed(mWh, 'Bins');
const WarehouseMap = lazyNamed(mWh, 'WarehouseMap');
const Capacity = lazyNamed(mWh, 'Capacity');
const Slotting = lazyNamed(mWh, 'Slotting');
const Docks = lazyNamed(mWh, 'Docks');
const mIn = () => import('./Inbound');
const ExpectedReceipts = lazyNamed(mIn, 'ExpectedReceipts');
const Receipts = lazyNamed(mIn, 'Receipts');
const ReceiptView = lazyNamed(mIn, 'ReceiptView');
const Putaway = lazyNamed(mIn, 'Putaway');
const CrossDock = lazyNamed(mIn, 'CrossDock');
const mSt = () => import('./StockOps');
const RealtimeStock = lazyNamed(mSt, 'RealtimeStock');
const TransitStock = lazyNamed(mSt, 'TransitStock');
const BlockedStock = lazyNamed(mSt, 'BlockedStock');
const MinMax = lazyNamed(mSt, 'MinMax');
const RotationRules = lazyNamed(mSt, 'RotationRules');
const StockAgeing = lazyNamed(mSt, 'StockAgeing');
const Transfers = lazyNamed(mSt, 'Transfers');
const BinMoves = lazyNamed(mSt, 'BinMoves');
const Replenishment = lazyNamed(mSt, 'Replenishment');
const MoveHistory = lazyNamed(mSt, 'MoveHistory');
const CycleCounts = lazyNamed(mSt, 'CycleCounts');
const CountApprovals = lazyNamed(mSt, 'CountApprovals');
const CountReconciliation = lazyNamed(mSt, 'CountReconciliation');
const CountAudit = lazyNamed(mSt, 'CountAudit');
const mOut = () => import('./Outbound');
const OrdersToPick = lazyNamed(mOut, 'OrdersToPick');
const PackingQueue = lazyNamed(mOut, 'PackingQueue');
const PackingStation = lazyNamed(mOut, 'PackingStation');
const OutboundPending = lazyNamed(mOut, 'OutboundPending');
const Shipments = lazyNamed(mOut, 'Shipments');
const ShipmentView = lazyNamed(mOut, 'ShipmentView');
const DockPlan = lazyNamed(mOut, 'DockPlan');
const mRet = () => import('./Returns');
const ReturnsList = lazyNamed(mRet, 'ReturnsList');
const DamagedStock = lazyNamed(mRet, 'DamagedStock');
const PurchaseList = lazyNamed(() => import('../Purchases'), 'PurchaseList');
const LossesBreakage = lazyNamed(mRet, 'LossesBreakage');
const WriteOffs = lazyNamed(mRet, 'WriteOffs');
const mRes = () => import('./Resources');
const Operators = lazyNamed(mRes, 'Operators');
const Tasks = lazyNamed(mRes, 'Tasks');
const Shifts = lazyNamed(mRes, 'Shifts');
const Productivity = lazyNamed(mRes, 'Productivity');
const Equipment = lazyNamed(mRes, 'Equipment');
const YardVisits = lazyNamed(mRes, 'YardVisits');
const YardDocks = lazyNamed(mRes, 'YardDocks');
const YardTimes = lazyNamed(mRes, 'YardTimes');
const mIntel = () => import('./Intel');
const IntelStocks = lazyNamed(mIntel, 'IntelStocks');
const IntelRotation = lazyNamed(mIntel, 'IntelRotation');
const IntelOccupancy = lazyNamed(mIntel, 'IntelOccupancy');
const IntelProductivity = lazyNamed(mIntel, 'IntelProductivity');
const IntelLosses = lazyNamed(mIntel, 'IntelLosses');
const IntelCosts = lazyNamed(mIntel, 'IntelCosts');
const AiStockouts = lazyNamed(mIntel, 'AiStockouts');
const AiReplenishment = lazyNamed(mIntel, 'AiReplenishment');
const AiSlotting = lazyNamed(mIntel, 'AiSlotting');
const AiWorkload = lazyNamed(mIntel, 'AiWorkload');
const AiAnomalies = lazyNamed(mIntel, 'AiAnomalies');
const AiCapacity = lazyNamed(mIntel, 'AiCapacity');
const mSet = () => import('./Settings');
const WmsSettings = lazyNamed(mSet, 'WmsSettings');
const mUsers = () => import('../settings/Users');
const ProfilesTab = lazyNamed(mUsers, 'ProfilesTab');

type Item = { path: string; label: string; element?: ReactNode; to?: string; role?: 'MANAGER' | 'ADMIN' };
type Group = { label: string; items: Item[] };
const M = 'MANAGER' as const;

/** Menu Logística: WMS (armazém) + o que já existia (picking, mapas, guias, entregas, transportadores) */
export const LOGISTICS: Group[] = [
  {
    label: '📊 Dashboard',
    items: [
      { path: '', label: '🗼 Control Tower', element: <ControlTower /> },
      { path: 'operacoes', label: '⏱️ Operações em tempo real', element: <LiveOps /> },
      { path: 'indicadores', label: '🎯 Indicadores', element: <WmsKpis /> },
      { path: 'alertas', label: '🔔 Alertas e tarefas', element: <WmsAlertsPage /> },
    ],
  },
  {
    label: '🏷️ Artigos',
    items: [
      { path: 'ficha-artigos', label: '🏷️ Ficha de artigos', to: '/artigos' },
      { path: 'artigo-360', label: '🔭 Product 360°', element: <Product360 /> },
      {
        path: 'familias',
        label: '🗂️ Famílias e categorias',
        element: (
          <>
            <PageHead title="🗂️ Famílias e categorias" sub="Famílias e subfamílias dos artigos" />
            <FamiliesTab />
          </>
        ),
      },
      {
        path: 'marcas',
        label: '🏷️ Marcas',
        element: (
          <>
            <PageHead title="🏷️ Marcas" sub="Marcas e sub-marcas dos artigos; o prefixo do código associa os artigos importados à marca" />
            <BrandsCrud />
          </>
        ),
      },
      {
        path: 'unidades',
        label: '📦 Unidades e embalagens',
        element: <LogisticCatalog key="u" view="unidades" title="📦 Unidades e embalagens" sub="Unidade base, caixa, palete e quantidades por embalagem" />,
      },
      {
        path: 'codigos',
        label: '🔖 Códigos de barras / QR',
        element: <LogisticCatalog key="c" view="codigos" title="🔖 Códigos de barras / QR" sub="EAN do artigo, da caixa e da palete — com leitura para testar" />,
      },
      {
        path: 'leitura',
        label: '📷 Ler código',
        element: (
          <>
            <PageHead title="📷 Ler código" sub="Leia ou escreva um código de barras, QR, lote, série ou posição" />
            <ScanBox />
          </>
        ),
      },
      { path: 'lotes', label: '🍇 Lotes / colheitas', element: <Lots /> },
      { path: 'series', label: '🔢 Números de série', element: <Serials /> },
      {
        path: 'dimensoes',
        label: '📏 Dimensões, pesos e volumes',
        element: <LogisticCatalog key="d" view="dimensoes" title="📏 Dimensões, pesos e volumes" sub="Medidas e peso por unidade, para cubicagem, arrumação e cargas" />,
      },
      {
        path: 'artigos-logistica',
        label: '⚙️ Parâmetros logísticos',
        element: <LogisticCatalog key="l" view="lotes" title="⚙️ Parâmetros logísticos" sub="Controlo de lote, validade, série, rotação, classe ABC e posição fixa" />,
      },
    ],
  },
  {
    label: '🏬 Armazéns e localizações',
    items: [
      { path: 'armazens', label: '🏬 Armazéns', element: <WmsWarehouses /> },
      { path: 'zonas', label: '🧭 Zonas e corredores', element: <Zones /> },
      { path: 'posicoes', label: '🗄️ Estantes e posições', element: <Bins /> },
      { path: 'mapa', label: '🗺️ Mapa do armazém', element: <WarehouseMap /> },
      { path: 'capacidade', label: '📐 Capacidade', element: <Capacity /> },
      { path: 'slotting', label: '🧩 Slotting', element: <Slotting /> },
      { path: 'cais', label: '🚪 Cais', element: <Docks /> },
    ],
  },
  {
    label: '📥 Receção (inbound)',
    items: [
      { path: 'previstas', label: '📅 Receções previstas', element: <ExpectedReceipts /> },
      { path: 'rececoes', label: '📥 Receções, ASN e agendamento', element: <Receipts /> },
      { path: 'arrumacao', label: '📦 Arrumação (putaway)', element: <Putaway /> },
      { path: 'cross-docking', label: '🔀 Cross-docking', element: <CrossDock /> },
    ],
  },
  {
    label: '📦 Gestão de stocks',
    items: [
      { path: 'stocks', label: '📦 Stock em tempo real', element: <RealtimeStock /> },
      { path: 'stocks-movimentos', label: '📚 Saldos e movimentos', to: '/stocks' },
      { path: 'transito', label: '🚚 Stock em trânsito', element: <TransitStock /> },
      { path: 'bloqueado', label: '⛔ Bloqueado / quarentena', element: <BlockedStock /> },
      { path: 'min-max', label: '📊 Mínimos, máximos e segurança', element: <MinMax /> },
      { path: 'rotacao', label: '🔁 FIFO / FEFO e rastreabilidade', element: <RotationRules /> },
      { path: 'antiguidade', label: '⏳ Antiguidade do stock', element: <StockAgeing /> },
    ],
  },
  {
    label: '🔄 Movimentos internos',
    items: [
      { path: 'transferencias', label: '🔄 Transferências entre armazéns', element: <Transfers /> },
      { path: 'movimentos-posicoes', label: '↔️ Movimentos e ajustamentos', element: <BinMoves /> },
      { path: 'reposicao', label: '🔼 Reposição do picking', element: <Replenishment /> },
      { path: 'movimentos', label: '🗂️ Histórico de movimentos', element: <MoveHistory /> },
    ],
  },
  {
    label: '📋 Inventários',
    items: [
      {
        path: 'inventario',
        label: '📋 Inventário geral',
        element: (
          <>
            <PageHead title="📋 Inventário geral" sub="Contagens de stock do armazém inteiro ou por zona, família ou posição" />
            <StockCountList />
          </>
        ),
      },
      { path: 'inventario-rotativo', label: '🔁 Inventário rotativo', element: <CycleCounts /> },
      { path: 'aprovacoes', label: '🖊️ Aprovação de ajustamentos', element: <CountApprovals />, role: M },
      { path: 'reconciliacao', label: '⚖️ Reconciliação', element: <CountReconciliation /> },
      { path: 'auditoria-inventario', label: '🕵️ Auditoria', element: <CountAudit /> },
    ],
  },
  {
    label: '🛒 Picking',
    items: [
      { path: 'encomendas', label: '📝 Encomendas para preparar', element: <OrdersToPick /> },
      { path: 'picking', label: '🛒 Folhas de picking', to: '/logistica/picking' },
    ],
  },
  {
    label: '🎁 Packing',
    items: [{ path: 'embalagem', label: '🎁 Conferência e embalamento', element: <PackingQueue /> }],
  },
  {
    label: '🚛 Expedição (outbound)',
    items: [
      { path: 'expedicoes-pendentes', label: '⏳ Expedições pendentes', element: <OutboundPending /> },
      { path: 'expedicoes', label: '🚛 Cargas e conferência de saída', element: <Shipments /> },
      { path: 'planeamento-cais', label: '🚪 Planeamento de cais', element: <DockPlan /> },
      { path: 'guias', label: '📄 Documentos de transporte', to: '/logistica/guias' },
    ],
  },
  {
    label: '↩️ Logística inversa',
    items: [
      { path: 'devolucoes-clientes', label: '↩️ Devoluções de clientes', element: <ReturnsList key="c" kind="CLIENTE" /> },
      {
        path: 'devolucoes-fornecedores',
        label: '↪️ Devoluções a fornecedores',
        element: (
          <PurchaseList
            fixedType="VDF"
            key="VDF"
            title="↪️ Devoluções a fornecedores"
            sub="O mesmo documento de Compras: a mercadoria sai do stock (primeiro a que está na quarentena) e fica por creditar até chegar a nota de crédito do fornecedor."
          />
        ),
      },
      { path: 'danificados', label: '💥 Danificados e reintegração', element: <DamagedStock /> },
      { path: 'quebras', label: '📉 Quebras e perdas', element: <LossesBreakage /> },
      { path: 'abates', label: '🗑️ Abates', element: <WriteOffs /> },
    ],
  },
  {
    label: '👷 Recursos e produtividade',
    items: [
      { path: 'operadores', label: '👷 Operadores', element: <Operators /> },
      { path: 'tarefas', label: '✅ Distribuição de tarefas', element: <Tasks /> },
      { path: 'turnos', label: '🕒 Turnos', element: <Shifts /> },
      { path: 'produtividade', label: '📈 Produtividade', element: <Productivity /> },
      { path: 'equipamentos', label: '🚜 Equipamentos e manutenção', element: <Equipment /> },
    ],
  },
  {
    label: '🅿️ Parque (YMS)',
    items: [
      { path: 'parque', label: '🚚 Viaturas, entradas e saídas', element: <YardVisits /> },
      { path: 'ocupacao-cais', label: '🚪 Ocupação de cais', element: <YardDocks /> },
      { path: 'tempos-espera', label: '⏱️ Tempos de espera', element: <YardTimes /> },
    ],
  },
  {
    label: '🧠 Warehouse Intelligence',
    items: [
      { path: 'intel/stocks', label: '📦 Stocks', element: <IntelStocks /> },
      { path: 'intel/rotacao', label: '🔁 Rotação', element: <IntelRotation /> },
      { path: 'intel/ocupacao', label: '📐 Ocupação', element: <IntelOccupancy /> },
      { path: 'intel/produtividade', label: '📈 Produtividade', element: <IntelProductivity /> },
      { path: 'intel/custos', label: '💶 Custos logísticos', element: <IntelCosts /> },
      { path: 'intel/perdas', label: '📉 Perdas e quebras', element: <IntelLosses /> },
    ],
  },
  {
    label: '🤖 IA',
    items: [
      { path: 'ia/ruturas', label: '⚠️ Previsão de ruturas', element: <AiStockouts /> },
      { path: 'ia/reposicao', label: '🔼 Reposição inteligente', element: <AiReplenishment /> },
      { path: 'ia/localizacoes', label: '🧩 Otimização de localizações', element: <AiSlotting /> },
      { path: 'ia/carga', label: '📅 Previsão de carga de trabalho', element: <AiWorkload /> },
      { path: 'ia/anomalias', label: '🔎 Deteção de anomalias', element: <AiAnomalies /> },
      { path: 'ia/capacidade', label: '🧪 Simulação de capacidade', element: <AiCapacity /> },
    ],
  },
  ...TMS,
  {
    label: '⚙️ Configurações',
    items: [
      { path: 'configuracoes', label: '📐 Regras operacionais', element: <WmsSettings key="r" section="rules" /> },
      { path: 'configuracoes/picking', label: '🛒 Estratégias de picking', element: <WmsSettings key="p" section="picking" /> },
      { path: 'configuracoes/arrumacao', label: '📥 Estratégias de arrumação', element: <WmsSettings key="a" section="putaway" /> },
      { path: 'configuracoes/automatismos', label: '⚡ Automatismos', element: <WmsSettings key="m" section="automations" /> },
      { path: 'configuracoes/auditoria', label: '🔐 Permissões e auditoria', element: <WmsSettings key="d" section="audit" /> },
      {
        path: 'configuracoes/perfis',
        label: '👥 Perfis de utilizador',
        element: (
          <>
            <PageHead title="👥 Perfis de utilizador" sub="O que cada perfil pode ver e fazer, incluindo o módulo Logística" />
            <ProfilesTab />
          </>
        ),
        role: 'ADMIN',
      },
      { path: 'configuracoes/integracoes', label: '🔌 Integrações', element: <WmsSettings key="i" section="integrations" /> },
    ],
  },
];

const TMS_PREFIX = '🚚 TMS · ';
const menuGroup = (g: Group) => ({
  label: g.label.replace(TMS_PREFIX, ''),
  children: g.items.map((i) => ({ to: i.to ?? (i.path ? `/logistica/${i.path}` : '/logistica'), label: i.label, role: i.role })),
});
/** Entradas do menu "Logística": tudo o que é TMS fica dentro de um só submenu "🚚 TMS" */
export const LOGISTICS_MENU = [
  ...LOGISTICS.filter((g) => !g.label.startsWith(TMS_PREFIX) && g.label !== '⚙️ Configurações').map(menuGroup),
  { label: '🚚 TMS', children: LOGISTICS.filter((g) => g.label.startsWith(TMS_PREFIX)).map(menuGroup) },
  ...LOGISTICS.filter((g) => g.label === '⚙️ Configurações').map(menuGroup),
];

export function logisticsRoutes() {
  return [
    ...LOGISTICS.flatMap((g) =>
      g.items.filter((i) => i.element).map((i) => <Route key={i.path || 'root'} path={i.path ? `logistica/${i.path}` : 'logistica'} element={i.element} />),
    ),
    ...tmsDetailRoutes(),
    <Route key="rv" path="logistica/rececoes/:id" element={<ReceiptView />} />,
    <Route key="pk" path="logistica/embalagem/:id" element={<PackingStation />} />,
    <Route key="sv" path="logistica/expedicoes/:id" element={<ShipmentView />} />,
  ];
}
