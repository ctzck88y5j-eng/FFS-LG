import { sql } from 'drizzle-orm';
import { type AuthUser, type CompanyContext, type Role } from '../common/auth.decorators';
import { addDays } from '../common/util';
import { type Row } from '../modules/executive/core';
import { CORPORATE } from '../modules/executive/exec';
import { ExecRecordsService } from '../modules/executive/records';

const mAdd = (d: string, n: number) => {
  const [y, m] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};

/** Exemplos do Executive: grupo, estratégia, KPIs, riscos, governação, projetos, decisões, património e sustentabilidade */
export async function seedExecutive(
  rec: ExecRecordsService,
  db: { execute: (q: ReturnType<typeof sql>) => Promise<{ rows: unknown[] }> },
  companyId: string,
  user: AuthUser,
  today: string,
) {
  const ctx = { companyId, role: 'ADMIN' as Role, salespersonId: null } as CompanyContext;
  const [{ n }] = (await db.execute(sql`select count(*)::int n from exec_records where company_id = ${companyId}`)).rows as Row[];
  if (n) return { skipped: true };
  const C = async (e: string, b: Row) => (await rec.create(ctx, user, e, b)) as Row;
  const y = Number(today.slice(0, 4));
  const D = (days: number) => addDays(today, days);
  const [co] = (await db.execute(sql`select name, tax_id from companies where id = ${companyId}`)).rows as Row[];

  // ── grupo ──
  const holding = await C('entities', {
    name: 'Demonstração Holding, SGPS, Lda',
    taxId: '599900024',
    kind: 'MAE',
    ownershipPct: 100,
    votingPct: 100,
    consolidation: 'INTEGRAL',
    activity: 'Gestão de participações sociais',
    cae: '64202',
    shareCapital: 50000,
  });
  const me = await C('entities', {
    name: String(co?.name ?? 'Empresa'),
    taxId: String(co?.tax_id ?? ''),
    kind: 'SUBSIDIARIA',
    parentId: holding.id,
    ownershipPct: 100,
    votingPct: 100,
    consolidation: 'INTEGRAL',
    activity: 'Comércio por grosso de bebidas',
    cae: '46341',
    shareCapital: 5000,
    isCurrent: true,
  });
  const logi = await C('entities', {
    name: 'Demonstração Logística, Unipessoal, Lda',
    taxId: '599900032',
    kind: 'SUBSIDIARIA',
    parentId: me.id,
    ownershipPct: 80,
    votingPct: 80,
    consolidation: 'INTEGRAL',
    activity: 'Transporte rodoviário de mercadorias',
    cae: '49410',
    shareCapital: 10000,
    acquisitionDate: `${y - 3}-04-01`,
    acquisitionCost: 60000,
  });
  const vinha = await C('entities', {
    name: 'Quinta Demonstração — Vinhos, Lda',
    taxId: '599900040',
    kind: 'ASSOCIADA',
    parentId: me.id,
    ownershipPct: 30,
    votingPct: 30,
    consolidation: 'EQUIVALENCIA',
    activity: 'Produção de vinho',
    cae: '11021',
    shareCapital: 100000,
    acquisitionDate: `${y - 5}-09-15`,
    acquisitionCost: 45000,
    dividendsReceived: 3000,
  });
  await C('entities', {
    name: 'Associação Comercial Demonstração',
    kind: 'PARTICIPADA',
    parentId: me.id,
    ownershipPct: 2,
    consolidation: 'CUSTO',
    activity: 'Associação empresarial',
    acquisitionCost: 500,
  });
  for (const [e, rows] of [
    [
      logi,
      [
        [y - 2, 410000, 52000, 31000, 21500, 380000, 140000, 120000, 9, 150000],
        [y - 1, 455000, 61000, 37000, 26800, 402000, 166000, 98000, 10, 168000],
      ],
    ],
    [
      vinha,
      [
        [y - 2, 820000, 140000, 95000, 61000, 1900000, 1100000, 420000, 14, 0],
        [y - 1, 870000, 152000, 104000, 70500, 1950000, 1170000, 380000, 15, 0],
      ],
    ],
  ] as Array<[Row, number[][]]>)
    for (const [year, revenue, ebitda, ebit, netIncome, totalAssets, equity, netDebt, employees, ic] of rows)
      await C('entityFinancials', { entityId: e.id, year, revenue, ebitda, ebit, netIncome, totalAssets, equity, netDebt, employees, intercompanySales: ic });

  // ── unidades, estabelecimentos e centros ──
  const uDist = await C('units', {
    code: 'UN-DIST',
    name: 'Distribuição Horeca',
    entityId: me.id,
    manager: 'Direção comercial',
    centerCodes: ['CL1', 'CL4'],
    revenueTarget: 650000,
    ebitdaTarget: 90000,
    description: 'Bebidas e cervejas para hotelaria, restauração e cafés',
  });
  const uPrem = await C('units', {
    code: 'UN-PREM',
    name: 'Vinhos e espirituosas premium',
    entityId: me.id,
    manager: 'Gestor de marca',
    centerCodes: ['CL2', 'CL3'],
    revenueTarget: 420000,
    ebitdaTarget: 70000,
    description: 'Garrafeiras, retalho especializado e grandes contas',
  });
  const uSup = await C('units', {
    code: 'UN-SUP',
    name: 'Serviços de suporte',
    entityId: me.id,
    manager: 'Direção financeira',
    centerCodes: ['LOG', 'ADM'],
    description: 'Logística, armazém, administrativo e financeiro',
  });
  const sHq = await C('sites', {
    name: 'Sede e armazém central',
    kind: 'SEDE',
    entityId: me.id,
    unitId: uSup.id,
    address: 'Zona Industrial, Lote 12',
    city: 'Leiria',
    postalCode: '2400-000',
    areaM2: 2400,
    employees: 14,
    ownership: 'PROPRIO',
    manager: 'Direção',
    openedAt: `${y - 12}-03-01`,
  });
  const sPorto = await C('sites', {
    name: 'Entreposto do Porto',
    kind: 'ARMAZEM',
    entityId: me.id,
    unitId: uDist.id,
    address: 'Rua da Indústria, 45',
    city: 'Maia',
    postalCode: '4470-000',
    areaM2: 900,
    employees: 4,
    ownership: 'ARRENDADO',
    monthlyRent: 3200,
    revenueTarget: 280000,
    manager: 'Responsável regional',
    openedAt: `${y - 4}-06-01`,
  });
  await C('sites', {
    name: 'Loja garrafeira Lisboa',
    kind: 'LOJA',
    entityId: me.id,
    unitId: uPrem.id,
    address: 'Avenida Central, 120',
    city: 'Lisboa',
    postalCode: '1000-000',
    areaM2: 140,
    employees: 2,
    ownership: 'ARRENDADO',
    monthlyRent: 2100,
    revenueTarget: 160000,
    openedAt: `${y - 2}-11-01`,
  });
  const rcDist = await C('respCenters', {
    code: 'RC-COM',
    name: 'Direção comercial',
    kind: 'PROVEITO',
    unitId: uDist.id,
    manager: 'Diretor comercial',
    centerCode: 'CL1',
    budget: 650000,
  });
  await C('respCenters', {
    code: 'RC-PREM',
    name: 'Negócio premium',
    kind: 'RESULTADO',
    unitId: uPrem.id,
    manager: 'Gestor de marca',
    centerCode: 'CL2',
    budget: 420000,
    parentId: rcDist.id,
  });
  await C('respCenters', { code: 'RC-LOG', name: 'Logística e armazém', kind: 'CUSTO', unitId: uSup.id, manager: 'Responsável de armazém', centerCode: 'LOG', budget: 95000 });
  await C('respCenters', { code: 'RC-ADM', name: 'Administrativo e financeiro', kind: 'CUSTO', unitId: uSup.id, manager: 'Diretor financeiro', centerCode: 'ADM', budget: 70000 });
  await C('respCenters', { code: 'RC-INV', name: 'Investimentos e frota', kind: 'INVESTIMENTO', unitId: uSup.id, manager: 'Gerência', budget: 120000 });

  // ── estratégia ──
  const plan = await C('plans', {
    title: `Plano estratégico ${y}–${y + 2}: Crescer com rentabilidade`,
    fromYear: y,
    toYear: y + 2,
    vision: 'Ser o distribuidor de bebidas de referência da Região Centro, reconhecido pelo serviço e pela seleção premium.',
    mission: 'Levar aos nossos clientes as melhores marcas, com entregas rápidas, fiáveis e um aconselhamento que faz crescer o seu negócio.',
    values: 'Compromisso com o cliente · Rigor · Equipa · Sustentabilidade',
    ambition: `Vendas de 1,3 M€ e margem EBITDA acima de 15% em ${y + 2}; presença em 3 regiões; frota 30% elétrica.`,
    status: 'EM_EXECUCAO',
  });
  const O = async (perspective: string, title: string, owner: string, progress: number, status = 'EM_CURSO', weight = 25) =>
    C('objectives', { planId: plan.id, perspective, title, owner, progress, status, weight, dueDate: `${y + 2}-12-31` });
  const o1 = await O('FINANCEIRA', 'Crescer as vendas 10% ao ano', 'Gerência', 55);
  const o2 = await O('FINANCEIRA', 'Manter a margem EBITDA acima de 15%', 'Direção financeira', 70);
  const o3 = await O('FINANCEIRA', 'Reduzir o ciclo de caixa em 15 dias', 'Direção financeira', 35, 'EM_RISCO');
  const o4 = await O('CLIENTES', 'Aumentar a base de clientes ativos em 20%', 'Direção comercial', 40);
  const o5 = await O('CLIENTES', 'Reduzir a dependência dos maiores clientes', 'Direção comercial', 30);
  const o6 = await O('PROCESSOS', 'Entregas no próprio dia ou no dia seguinte em 95% das encomendas', 'Logística', 60);
  const o7 = await O('PROCESSOS', 'Digitalizar a encomenda dos clientes (portal B2B)', 'Sistemas', 25);
  const o8 = await O('APRENDIZAGEM', '20 horas de formação por colaborador e ano', 'Recursos humanos', 45);
  const o9 = await O('APRENDIZAGEM', 'Reduzir a rotação de pessoal para menos de 10%', 'Recursos humanos', 50);
  const K = (b: Row) => C('kpis', { frequency: 'MENSAL', tolerancePct: 10, ...b });
  await K({
    code: 'F1',
    name: 'Crescimento das vendas',
    kind: 'KPI',
    perspective: 'FINANCEIRA',
    objectiveId: o1.id,
    metric: 'sales_growth',
    unit: '%',
    direction: 'SUBIR',
    baseline: 0,
    target: 10,
    owner: 'Gerência',
  });
  await K({
    code: 'F2',
    name: 'Margem EBITDA',
    kind: 'KPI',
    perspective: 'FINANCEIRA',
    objectiveId: o2.id,
    metric: 'ebitda_pct',
    unit: '%',
    direction: 'SUBIR',
    baseline: 10,
    target: 15,
    owner: 'Direção financeira',
  });
  await K({
    code: 'F3',
    name: 'ROE',
    kind: 'KPI',
    perspective: 'FINANCEIRA',
    objectiveId: o2.id,
    metric: 'roe',
    unit: '%',
    direction: 'SUBIR',
    baseline: 8,
    target: 15,
    owner: 'Gerência',
  });
  await K({
    code: 'F4',
    name: 'Ciclo de conversão de caixa',
    kind: 'KR',
    perspective: 'FINANCEIRA',
    objectiveId: o3.id,
    metric: 'ccc',
    unit: 'dias',
    direction: 'DESCER',
    baseline: 60,
    target: 45,
    owner: 'Direção financeira',
  });
  await K({
    code: 'F5',
    name: 'Dívida líquida / EBITDA',
    kind: 'KPI',
    perspective: 'FINANCEIRA',
    metric: 'net_debt_ebitda',
    unit: 'x',
    direction: 'DESCER',
    baseline: 2,
    target: 1.5,
    owner: 'Direção financeira',
  });
  await K({
    code: 'C1',
    name: 'Clientes ativos',
    kind: 'KR',
    perspective: 'CLIENTES',
    objectiveId: o4.id,
    metric: 'customers_active',
    unit: '',
    direction: 'SUBIR',
    baseline: 40,
    target: 60,
    owner: 'Direção comercial',
  });
  await K({
    code: 'C2',
    name: 'Peso dos 5 maiores clientes',
    kind: 'KR',
    perspective: 'CLIENTES',
    objectiveId: o5.id,
    metric: 'top5_customers',
    unit: '%',
    direction: 'DESCER',
    baseline: 55,
    target: 40,
    owner: 'Direção comercial',
  });
  const nps = await K({
    code: 'C3',
    name: 'Satisfação dos clientes (NPS)',
    kind: 'KPI',
    perspective: 'CLIENTES',
    objectiveId: o4.id,
    unit: 'pts',
    direction: 'SUBIR',
    baseline: 30,
    target: 50,
    frequency: 'TRIMESTRAL',
    owner: 'Direção comercial',
  });
  const otif = await K({
    code: 'P1',
    name: 'Entregas no prazo e completas (OTIF)',
    kind: 'KR',
    perspective: 'PROCESSOS',
    objectiveId: o6.id,
    unit: '%',
    direction: 'SUBIR',
    baseline: 88,
    target: 95,
    owner: 'Logística',
  });
  const b2b = await K({
    code: 'P2',
    name: 'Encomendas recebidas pelo portal B2B',
    kind: 'KR',
    perspective: 'PROCESSOS',
    objectiveId: o7.id,
    unit: '%',
    direction: 'SUBIR',
    baseline: 0,
    target: 40,
    owner: 'Sistemas',
  });
  await K({
    code: 'P3',
    name: 'Planos de ação concluídos',
    kind: 'KPI',
    perspective: 'PROCESSOS',
    metric: 'actions_done_pct',
    unit: '%',
    direction: 'SUBIR',
    baseline: 0,
    target: 80,
    owner: 'Gerência',
  });
  await K({
    code: 'A1',
    name: 'Horas de formação por colaborador',
    kind: 'KR',
    perspective: 'APRENDIZAGEM',
    objectiveId: o8.id,
    metric: 'training_hours',
    unit: 'h',
    direction: 'SUBIR',
    baseline: 5,
    target: 20,
    frequency: 'ANUAL',
    owner: 'Recursos humanos',
  });
  await K({
    code: 'A2',
    name: 'Rotação de pessoal',
    kind: 'KR',
    perspective: 'APRENDIZAGEM',
    objectiveId: o9.id,
    metric: 'turnover',
    unit: '%',
    direction: 'DESCER',
    baseline: 18,
    target: 10,
    frequency: 'ANUAL',
    owner: 'Recursos humanos',
  });
  await K({
    code: 'A3',
    name: 'Vendas por colaborador',
    kind: 'KPI',
    perspective: 'APRENDIZAGEM',
    metric: 'revenue_per_employee',
    unit: '€',
    direction: 'SUBIR',
    baseline: 50000,
    target: 70000,
    owner: 'Gerência',
  });
  for (let i = 11; i >= 0; i--) {
    const p = mAdd(today, -i);
    await C('kpiValues', { kpiId: otif.id, period: p, value: Math.round((88 + (11 - i) * 0.55 + (i % 3 === 0 ? -1.2 : 0.4)) * 10) / 10, target: 95 });
    await C('kpiValues', { kpiId: b2b.id, period: p, value: Math.max(0, Math.round((11 - i) * 2.6 - 4)), target: 40 });
    if (i % 3 === 0) await C('kpiValues', { kpiId: nps.id, period: p, value: 32 + (11 - i) * 1.4, target: 50 });
  }
  const A = (b: Row) => C('actions', b);
  await A({
    title: 'Lançar o portal B2B de encomendas',
    origin: 'OBJETIVO',
    objectiveId: o7.id,
    owner: 'Sistemas',
    startDate: D(-120),
    dueDate: D(60),
    cost: 18000,
    status: 'EM_CURSO',
    progress: 55,
  });
  await A({
    title: 'Campanha de angariação de clientes na Região Norte',
    origin: 'OBJETIVO',
    objectiveId: o4.id,
    owner: 'Direção comercial',
    startDate: D(-90),
    dueDate: D(30),
    cost: 6000,
    status: 'EM_CURSO',
    progress: 70,
  });
  await A({
    title: 'Rever condições de pagamento dos 20 maiores clientes',
    origin: 'OBJETIVO',
    objectiveId: o3.id,
    owner: 'Direção financeira',
    startDate: D(-60),
    dueDate: D(-10),
    status: 'ATRASADA',
    progress: 40,
  });
  await A({
    title: 'Plano de formação anual aprovado',
    origin: 'OBJETIVO',
    objectiveId: o8.id,
    owner: 'Recursos humanos',
    startDate: D(-300),
    dueDate: D(-240),
    status: 'CONCLUIDA',
    progress: 100,
  });
  await A({
    title: 'Otimização das rotas de entrega',
    origin: 'OBJETIVO',
    objectiveId: o6.id,
    owner: 'Logística',
    startDate: D(-200),
    dueDate: D(-30),
    cost: 2500,
    status: 'CONCLUIDA',
    progress: 100,
  });
  await A({
    title: 'Seguro de crédito para os 5 maiores clientes',
    origin: 'RISCO',
    objectiveId: o5.id,
    owner: 'Direção financeira',
    startDate: D(-20),
    dueDate: D(40),
    cost: 4200,
    status: 'PLANEADA',
    progress: 0,
  });
  for (const [kind, text, impact] of [
    ['FORCA', 'Carteira de marcas premium exclusivas na região', 5],
    ['FORCA', 'Frota própria e entregas em 24 horas', 4],
    ['FORCA', 'Equipa comercial experiente e próxima dos clientes', 4],
    ['FRAQUEZA', 'Dependência de um número reduzido de grandes clientes', 4],
    ['FRAQUEZA', 'Processos de encomenda ainda manuais (telefone e e-mail)', 3],
    ['FRAQUEZA', 'Prazo médio de recebimento acima do setor', 3],
    ['OPORTUNIDADE', 'Crescimento do turismo e da restauração na região', 5],
    ['OPORTUNIDADE', 'Procura crescente de vinhos de pequenos produtores e sem álcool', 4],
    ['OPORTUNIDADE', 'Apoios do PRR à descarbonização da frota', 3],
    ['AMEACA', 'Entrada de distribuidores nacionais com preços agressivos', 4],
    ['AMEACA', 'Subida do custo dos combustíveis e da energia', 3],
    ['AMEACA', 'Alterações fiscais ao IABA (bebidas alcoólicas)', 3],
  ] as Array<[string, string, number]>)
    await C('swot', { planId: plan.id, kind, text, impact });

  // ── riscos ──
  const RK = (b: Row) => C('risks', { status: 'ATIVO', reviewDate: D(90), ...b });
  await RK({
    category: 'COMERCIAL',
    title: 'Perda de um dos 5 maiores clientes',
    cause: 'Concorrência de preço e consolidação do setor Horeca',
    consequence: 'Quebra de vendas superior a 10%',
    probability: 3,
    impact: 5,
    residualProbability: 2,
    residualImpact: 4,
    owner: 'Direção comercial',
    mitigation: 'Contratos anuais com rappel, visitas mensais e diversificação da carteira',
    contingency: 'Plano de ataque a 30 clientes-alvo e ajuste da estrutura de custos variáveis',
    trigger: 'Quebra de encomendas de um grande cliente superior a 30% em 2 meses',
    exposure: 120000,
  });
  await RK({
    category: 'FINANCEIRO',
    title: 'Incumprimento de clientes (risco de crédito)',
    cause: 'Fragilidade financeira da restauração',
    consequence: 'Perdas por imparidade e falta de liquidez',
    probability: 3,
    impact: 4,
    residualProbability: 2,
    residualImpact: 3,
    owner: 'Direção financeira',
    mitigation: 'Limites de crédito, bloqueio automático e seguro de crédito',
    contingency: 'Cobrança judicial e linha de factoring',
    exposure: 35000,
  });
  await RK({
    category: 'FINANCEIRO',
    title: 'Subida das taxas de juro',
    cause: 'Política monetária do BCE',
    consequence: 'Aumento dos encargos financeiros',
    probability: 2,
    impact: 2,
    residualProbability: 2,
    residualImpact: 2,
    owner: 'Direção financeira',
    mitigation: 'Dívida reduzida e negociação de taxa fixa',
    contingency: 'Amortização antecipada com caixa excedentária',
    exposure: 4000,
  });
  await RK({
    category: 'FORNECEDORES',
    title: 'Rutura de abastecimento de uma marca principal',
    cause: 'Dependência de poucos fornecedores e importadores',
    consequence: 'Vendas perdidas e insatisfação dos clientes',
    probability: 3,
    impact: 4,
    residualProbability: 2,
    residualImpact: 3,
    owner: 'Compras',
    mitigation: 'Stock de segurança, contratos de fornecimento e fornecedores alternativos',
    contingency: 'Substituição por marcas equivalentes já homologadas',
    exposure: 60000,
  });
  await RK({
    category: 'OPERACIONAL',
    title: 'Acidente com viatura de entrega',
    cause: 'Elevada quilometragem diária',
    consequence: 'Danos pessoais, paragem da viatura e atrasos',
    probability: 2,
    impact: 4,
    residualProbability: 2,
    residualImpact: 2,
    owner: 'Logística',
    mitigation: 'Formação de condução defensiva, manutenção preventiva e telemetria',
    contingency: 'Viatura de substituição contratada com a locadora',
    exposure: 25000,
  });
  await RK({
    category: 'OPERACIONAL',
    title: 'Incêndio ou inundação no armazém central',
    cause: 'Concentração do stock num único local',
    consequence: 'Perda de stock e interrupção da atividade',
    probability: 1,
    impact: 5,
    residualProbability: 1,
    residualImpact: 3,
    owner: 'Gerência',
    mitigation: 'Seguro multirriscos, deteção de incêndio e inspeções anuais',
    contingency: 'Entreposto do Porto como armazém alternativo; plano de continuidade',
    exposure: 400000,
  });
  await RK({
    category: 'TECNOLOGICO',
    title: 'Ataque informático (ransomware)',
    cause: 'Phishing e sistemas expostos',
    consequence: 'Paragem da faturação e perda de dados',
    probability: 3,
    impact: 5,
    residualProbability: 2,
    residualImpact: 3,
    owner: 'Sistemas',
    mitigation: 'Cópias de segurança diárias fora do local, autenticação forte e formação',
    contingency: 'Plano de recuperação: repor a cópia em 24 horas; seguro ciber',
    exposure: 50000,
  });
  await RK({
    category: 'TECNOLOGICO',
    title: 'Falha da comunicação com a AT',
    cause: 'Indisponibilidade dos serviços ou certificados expirados',
    consequence: 'Documentos por comunicar e coimas',
    probability: 2,
    impact: 3,
    residualProbability: 1,
    residualImpact: 2,
    owner: 'Sistemas',
    mitigation: 'Monitorização e alerta de certificados',
    contingency: 'Comunicação posterior dentro do prazo legal',
    exposure: 3000,
  });
  await RK({
    category: 'LEGAL',
    title: 'Alterações ao IABA e à rotulagem',
    cause: 'Novas regras fiscais e europeias',
    consequence: 'Aumento de preços e custos de conformidade',
    probability: 3,
    impact: 3,
    residualProbability: 3,
    residualImpact: 2,
    owner: 'Direção financeira',
    mitigation: 'Acompanhamento legislativo com a associação do setor',
    contingency: 'Revisão de tabelas de preços',
    exposure: 15000,
  });
  await RK({
    category: 'ESTRATEGICO',
    title: 'Entrada de um concorrente nacional na região',
    cause: 'Expansão de grupos de distribuição',
    consequence: 'Pressão sobre preços e margens',
    probability: 4,
    impact: 4,
    residualProbability: 3,
    residualImpact: 3,
    owner: 'Gerência',
    mitigation: 'Diferenciação pelo serviço e pela gama premium; fidelização',
    contingency: 'Parcerias com produtores exclusivos',
    exposure: 80000,
  });
  await RK({
    category: 'AMBIENTAL',
    title: 'Restrições à circulação de veículos a gasóleo',
    cause: 'Zonas de emissões reduzidas nas cidades',
    consequence: 'Necessidade de renovar a frota',
    probability: 3,
    impact: 3,
    residualProbability: 2,
    residualImpact: 2,
    owner: 'Logística',
    mitigation: 'Plano de eletrificação da frota',
    contingency: 'Recurso a transportador com veículos elétricos',
    exposure: 30000,
  });

  // ── governação ──
  const B = (b: Row) => C('bodies', { startDate: `${y - 1}-04-01`, endDate: `${y + 2}-03-31`, ...b });
  await B({ body: 'ASSEMBLEIA_GERAL', name: 'Presidente da mesa — Sócio A', role: 'Presidente da mesa', gender: 'M' });
  await B({ body: 'GERENCIA', name: 'Gerente — Sócio A', role: 'Gerente', executive: true, gender: 'M' });
  await B({ body: 'GERENCIA', name: 'Gerente — Sócia B', role: 'Gerente', executive: true, gender: 'F' });
  await B({ body: 'FISCAL_UNICO', name: 'Revisor Oficial de Contas (SROC)', role: 'Fiscal único', independent: true, gender: '' });
  await B({ body: 'COMISSAO_EXECUTIVA', name: 'Diretora financeira', role: 'Diretora financeira', executive: true, gender: 'F' });
  await B({ body: 'COMISSAO_EXECUTIVA', name: 'Diretor comercial', role: 'Diretor comercial', executive: true, gender: 'M' });
  await B({ body: 'SECRETARIO', name: 'Advogada externa', role: 'Secretária da sociedade', independent: true, gender: 'F' });
  const CT = (b: Row) => C('contracts', { status: 'ATIVO', ...b });
  await CT({
    title: 'Distribuição exclusiva — marca de cerveja artesanal',
    counterparty: 'Fornecedor de cerveja',
    kind: 'FORNECEDOR',
    annualValue: 180000,
    startDate: `${y - 2}-01-01`,
    endDate: `${y + 1}-12-31`,
    autoRenew: true,
    noticeDays: 90,
    owner: 'Compras',
  });
  await CT({
    title: 'Arrendamento do entreposto do Porto',
    counterparty: 'Imobiliária Norte',
    kind: 'ARRENDAMENTO',
    annualValue: 38400,
    startDate: `${y - 4}-06-01`,
    endDate: D(75),
    autoRenew: true,
    noticeDays: 120,
    owner: 'Gerência',
    notes: 'Renova por 5 anos se não for denunciado',
  });
  await CT({
    title: 'Fornecimento anual — grupo hoteleiro',
    counterparty: 'Grupo hoteleiro (cliente)',
    kind: 'CLIENTE',
    annualValue: 95000,
    startDate: `${y}-01-01`,
    endDate: `${y}-12-31`,
    autoRenew: false,
    noticeDays: 30,
    owner: 'Direção comercial',
  });
  await CT({
    title: 'Renting de 4 viaturas de distribuição',
    counterparty: 'Locadora',
    kind: 'SERVICOS',
    annualValue: 28800,
    startDate: `${y - 1}-03-01`,
    endDate: `${y + 3}-02-28`,
    noticeDays: 60,
    owner: 'Logística',
  });
  await CT({
    title: 'Licença e manutenção do ERP',
    counterparty: 'Fornecedor de software',
    kind: 'LICENCIAMENTO',
    annualValue: 3600,
    startDate: `${y - 1}-01-01`,
    endDate: D(20),
    autoRenew: true,
    noticeDays: 30,
    owner: 'Sistemas',
  });
  await CT({ title: 'Pacto social e acordo parassocial', counterparty: 'Sócios', kind: 'SOCIETARIO', startDate: `${y - 12}-03-01`, owner: 'Gerência' });
  const LI = (b: Row) => C('licenses', { siteId: sHq.id, owner: 'Gerência', ...b });
  await LI({
    name: 'Estatuto de Depositário Autorizado (IABA)',
    kind: 'AUTORIZACAO',
    issuer: 'Autoridade Tributária e Aduaneira',
    number: 'PT000000001',
    issued: `${y - 6}-05-10`,
    expires: `${y + 4}-05-10`,
  });
  await LI({ name: 'Licença de utilização do armazém', kind: 'LICENCA', issuer: 'Câmara Municipal', number: '123/2014', issued: `${y - 12}-02-01` });
  await LI({ name: 'Certificação HACCP', kind: 'CERTIFICACAO', issuer: 'Entidade certificadora', number: 'HACCP-0001', issued: `${y - 2}-02-15`, expires: D(45), cost: 1800 });
  await LI({
    name: 'Licença de transporte de mercadorias por conta de outrem',
    kind: 'ALVARA',
    issuer: 'IMT',
    number: 'IMT-12345',
    issued: `${y - 3}-04-01`,
    expires: `${y + 2}-04-01`,
    siteId: sPorto.id,
  });
  await LI({ name: 'Registo da marca própria de vinho', kind: 'MARCA', issuer: 'INPI', number: '600000', issued: `${y - 5}-09-01`, expires: `${y + 5}-09-01`, cost: 230 });
  const IS = (b: Row) => C('insurance', b);
  await IS({
    name: 'Acidentes de trabalho',
    kind: 'ACIDENTES_TRABALHO',
    insurer: 'Seguradora A',
    policy: 'AT-1001',
    premium: 4200,
    startDate: `${y}-01-01`,
    renewal: `${y + 1}-01-01`,
    coverage: 'Todos os colaboradores — obrigatório (Lei 98/2009)',
    broker: 'Corretor',
  });
  await IS({
    name: 'Multirriscos empresarial — armazém central',
    kind: 'MULTIRRISCOS',
    insurer: 'Seguradora A',
    policy: 'MR-2002',
    insuredCapital: 1200000,
    premium: 3900,
    deductible: 2500,
    startDate: `${y}-03-01`,
    renewal: `${y + 1}-03-01`,
    coverage: 'Incêndio, inundação, roubo, fenómenos sísmicos, perda de exploração',
  });
  await IS({
    name: 'Responsabilidade civil de exploração',
    kind: 'RESPONSABILIDADE_CIVIL',
    insurer: 'Seguradora B',
    policy: 'RC-3003',
    insuredCapital: 500000,
    premium: 950,
    startDate: `${y}-02-01`,
    renewal: `${y + 1}-02-01`,
  });
  await IS({ name: 'Frota (4 viaturas)', kind: 'FROTA', insurer: 'Seguradora B', policy: 'FR-4004', premium: 3600, startDate: `${y}-01-15`, renewal: D(24) });
  await IS({
    name: 'Seguro de crédito',
    kind: 'CREDITO',
    insurer: 'Seguradora de crédito',
    policy: 'CR-5005',
    insuredCapital: 250000,
    premium: 2100,
    startDate: `${y}-06-01`,
    renewal: `${y + 1}-06-01`,
  });
  await IS({
    name: 'Ciber-risco',
    kind: 'CIBER',
    insurer: 'Seguradora C',
    policy: 'CB-6006',
    insuredCapital: 100000,
    premium: 1100,
    startDate: `${y}-09-01`,
    renewal: `${y + 1}-09-01`,
  });
  const au1 = await C('audits', {
    title: 'Auditoria ao ciclo de vendas e cobranças',
    area: 'Vendas',
    scope: 'Faturação, notas de crédito, limites de crédito e cobranças',
    auditor: 'Auditor interno',
    plannedDate: D(-120),
    doneDate: D(-100),
    rating: 'MELHORIA',
    conclusion: 'Controlos genericamente adequados; notas de crédito sem aprovação prévia e limites de crédito desatualizados.',
    status: 'CONCLUIDA',
  });
  const au2 = await C('audits', {
    title: 'Auditoria aos inventários',
    area: 'Stocks',
    scope: 'Contagens, quebras e acertos',
    auditor: 'Auditor interno',
    plannedDate: D(-40),
    doneDate: D(-35),
    rating: 'SATISFATORIO',
    conclusion: 'Diferenças de inventário dentro da tolerância.',
    status: 'CONCLUIDA',
  });
  await C('audits', {
    title: 'Auditoria à segurança informática e RGPD',
    area: 'Sistemas',
    scope: 'Acessos, cópias de segurança, registos de tratamento',
    auditor: 'Consultor externo',
    plannedDate: D(45),
    status: 'PLANEADA',
  });
  await C('findings', {
    auditId: au1.id,
    title: 'Notas de crédito emitidas sem aprovação',
    severity: 'ALTA',
    recommendation: 'Exigir aprovação da direção para notas de crédito acima de 250 €',
    owner: 'Direção financeira',
    dueDate: D(-15),
    status: 'EM_CURSO',
  });
  await C('findings', {
    auditId: au1.id,
    title: 'Limites de crédito sem revisão há mais de 1 ano',
    severity: 'MEDIA',
    recommendation: 'Revisão semestral dos limites com base no histórico de pagamentos',
    owner: 'Direção financeira',
    dueDate: D(30),
    status: 'ABERTA',
  });
  await C('findings', {
    auditId: au2.id,
    title: 'Quebras sem registo do motivo',
    severity: 'BAIXA',
    recommendation: 'Tornar obrigatório o motivo nas quebras',
    owner: 'Armazém',
    dueDate: D(-20),
    status: 'FECHADA',
  });
  const CTRL = (b: Row) => C('controls', b);
  await CTRL({
    process: 'VENDAS',
    control: 'Aprovação de notas de crédito acima de 250 €',
    objective: 'Evitar descontos e devoluções não autorizados',
    kind: 'PREVENTIVO',
    frequency: 'POR_OPERACAO',
    owner: 'Direção financeira',
    lastTest: D(-30),
    result: 'DEFICIENTE',
  });
  await CTRL({
    process: 'VENDAS',
    control: 'Bloqueio automático de clientes acima do limite de crédito',
    objective: 'Limitar o risco de crédito',
    kind: 'PREVENTIVO',
    frequency: 'POR_OPERACAO',
    owner: 'Direção financeira',
    lastTest: D(-30),
    result: 'EFICAZ',
  });
  await CTRL({
    process: 'COMPRAS',
    control: 'Aprovação de encomendas acima do limite de autorização',
    objective: 'Segregação entre quem compra e quem aprova',
    kind: 'PREVENTIVO',
    frequency: 'POR_OPERACAO',
    owner: 'Gerência',
    lastTest: D(-60),
    result: 'EFICAZ',
  });
  await CTRL({
    process: 'TESOURARIA',
    control: 'Reconciliação bancária mensal',
    objective: 'Detetar movimentos não registados',
    kind: 'DETETIVO',
    frequency: 'MENSAL',
    owner: 'Contabilidade',
    lastTest: D(-10),
    result: 'EFICAZ',
  });
  await CTRL({
    process: 'TESOURARIA',
    control: 'Pagamentos com dupla assinatura acima de 5000 €',
    objective: 'Evitar pagamentos indevidos',
    kind: 'PREVENTIVO',
    frequency: 'POR_OPERACAO',
    owner: 'Gerência',
    result: 'NAO_TESTADO',
  });
  await CTRL({
    process: 'STOCKS',
    control: 'Contagens cíclicas mensais por classe ABC',
    objective: 'Garantir a fiabilidade do inventário',
    kind: 'DETETIVO',
    frequency: 'MENSAL',
    owner: 'Armazém',
    lastTest: D(-35),
    result: 'EFICAZ',
  });
  await CTRL({
    process: 'SISTEMAS',
    control: 'Revisão trimestral dos utilizadores e perfis de acesso',
    objective: 'Segregação de funções e acessos mínimos',
    kind: 'DETETIVO',
    frequency: 'TRIMESTRAL',
    owner: 'Sistemas',
    lastTest: D(-100),
    result: 'EFICAZ',
  });
  await CTRL({
    process: 'SISTEMAS',
    control: 'Teste de reposição das cópias de segurança',
    objective: 'Garantir a recuperação após incidente',
    kind: 'CORRETIVO',
    frequency: 'TRIMESTRAL',
    owner: 'Sistemas',
    result: 'NAO_TESTADO',
  });
  await CTRL({
    process: 'RH',
    control: 'Validação do processamento salarial por uma segunda pessoa',
    objective: 'Evitar erros e pagamentos indevidos',
    kind: 'DETETIVO',
    frequency: 'MENSAL',
    owner: 'Recursos humanos',
    lastTest: D(-20),
    result: 'EFICAZ',
  });
  for (const g of [
    {
      activity: 'Faturação e gestão de clientes',
      purpose: 'Execução dos contratos de venda e obrigações fiscais',
      legalBasis: 'CONTRATO',
      subjects: 'Clientes e contactos de clientes',
      dataCategories: 'Identificação, NIF, contactos, morada',
      retention: '10 anos (obrigações fiscais)',
      processors: 'Fornecedor do ERP (alojamento)',
      security: 'Acessos por perfil, cifra em trânsito, cópias de segurança',
    },
    {
      activity: 'Gestão de recursos humanos e processamento salarial',
      purpose: 'Execução do contrato de trabalho e obrigações legais',
      legalBasis: 'OBRIGACAO_LEGAL',
      subjects: 'Colaboradores e familiares',
      dataCategories: 'Identificação, NIF, NISS, IBAN, remunerações, dados de saúde (aptidão)',
      sensitive: true,
      retention: 'Até 5 anos após a cessação; recibos 10 anos',
      processors: 'Medicina do trabalho, seguradora',
      security: 'Acesso restrito a RH',
      dpiaRequired: false,
    },
    {
      activity: 'Recrutamento',
      purpose: 'Seleção de candidatos',
      legalBasis: 'CONSENTIMENTO',
      subjects: 'Candidatos',
      dataCategories: 'CV, contactos, experiência',
      retention: '1 ano após o processo',
      security: 'Acesso restrito a RH',
    },
    {
      activity: 'Marketing e newsletters',
      purpose: 'Comunicação de promoções',
      legalBasis: 'CONSENTIMENTO',
      subjects: 'Clientes e prospetos',
      dataCategories: 'Nome e e-mail',
      retention: 'Até retirada do consentimento',
      processors: 'Plataforma de e-mail marketing',
      transfers: 'EUA (cláusulas contratuais-tipo)',
    },
    {
      activity: 'Videovigilância do armazém',
      purpose: 'Segurança de pessoas e bens',
      legalBasis: 'INTERESSE_LEGITIMO',
      subjects: 'Colaboradores e visitantes',
      dataCategories: 'Imagem',
      retention: '30 dias (Lei 34/2013)',
      security: 'Gravador em sala fechada',
      dpiaRequired: true,
    },
  ])
    await C('gdprActivities', g);
  await C('gdprRequests', { subject: 'Ex-colaborador', kind: 'ACESSO', receivedAt: D(-40), answeredAt: D(-25), status: 'RESPONDIDO' });
  await C('gdprRequests', { subject: 'Cliente particular', kind: 'APAGAMENTO', receivedAt: D(-35), status: 'ABERTO', notes: 'Verificar obrigações fiscais antes de apagar' });
  await C('gdprRequests', { subject: 'Subscritor da newsletter', kind: 'OPOSICAO', receivedAt: D(-5), status: 'ABERTO' });

  // ── projetos ──
  const P = (b: Row) => C('projects', b);
  const pB2b = await P({
    code: 'PRJ-01',
    name: 'Portal B2B de encomendas',
    objectiveId: o7.id,
    unitId: uDist.id,
    sponsor: 'Gerência',
    manager: 'Responsável de sistemas',
    team: 'Sistemas, comercial, armazém',
    startDate: D(-150),
    endDate: D(75),
    budget: 24000,
    capex: 18000,
    expectedBenefit: 45000,
    status: 'EM_CURSO',
    progress: 55,
    health: 'AMARELO',
    goals: '40% das encomendas pelo portal; menos 2 horas diárias de introdução manual',
    description: 'Portal para os clientes Horeca encomendarem 24/7, com preços e stock em tempo real.',
  });
  const pFleet = await P({
    code: 'PRJ-02',
    name: 'Eletrificação da frota (fase 1)',
    objectiveId: o6.id,
    unitId: uSup.id,
    sponsor: 'Gerência',
    manager: 'Responsável de logística',
    startDate: D(-60),
    endDate: D(240),
    budget: 95000,
    capex: 90000,
    expectedBenefit: 14000,
    status: 'EM_CURSO',
    progress: 20,
    health: 'VERDE',
    goals: '2 viaturas elétricas e posto de carregamento; -30% de CO2 da frota',
    description: 'Substituição de 2 carrinhas a gasóleo e instalação de carregadores no armazém.',
  });
  const pNorth = await P({
    code: 'PRJ-03',
    name: 'Expansão comercial para a Região Norte',
    objectiveId: o4.id,
    unitId: uDist.id,
    sponsor: 'Gerência',
    manager: 'Diretor comercial',
    startDate: D(-200),
    endDate: D(30),
    budget: 40000,
    expectedBenefit: 150000,
    status: 'EM_CURSO',
    progress: 80,
    health: 'VERMELHO',
    goals: '25 novos clientes e 150 000 € de vendas anuais',
    results: '14 clientes angariados até agora',
  });
  await P({
    code: 'PRJ-04',
    name: 'Armazém automático de picking (estudo)',
    unitId: uSup.id,
    sponsor: 'Gerência',
    manager: 'Responsável de armazém',
    startDate: D(30),
    endDate: D(210),
    budget: 8000,
    expectedBenefit: 0,
    status: 'PROPOSTO',
    progress: 0,
    health: 'VERDE',
    description: 'Estudo de viabilidade de sistema semiautomático de picking.',
  });
  await P({
    code: 'PRJ-05',
    name: 'Implementação do novo ERP',
    unitId: uSup.id,
    sponsor: 'Gerência',
    manager: 'Diretora financeira',
    startDate: D(-400),
    endDate: D(-60),
    budget: 15000,
    capex: 12000,
    expectedBenefit: 20000,
    actualBenefit: 22000,
    status: 'CONCLUIDO',
    progress: 100,
    health: 'VERDE',
    results: 'Faturação, stocks, compras, RH e financeiro integrados',
  });
  const M = (b: Row) => C('milestones', b);
  await M({ projectId: pB2b.id, title: 'Especificação aprovada', dueDate: D(-120), doneDate: D(-118), owner: 'Sistemas', deliverable: 'Caderno de encargos' });
  await M({ projectId: pB2b.id, title: 'Protótipo com 5 clientes-piloto', dueDate: D(-20), owner: 'Sistemas', deliverable: 'Portal em teste' });
  await M({ projectId: pB2b.id, title: 'Arranque para todos os clientes', dueDate: D(75), owner: 'Comercial', deliverable: 'Portal em produção' });
  await M({ projectId: pFleet.id, title: 'Candidatura ao apoio à descarbonização', dueDate: D(-30), doneDate: D(-32), owner: 'Direção financeira' });
  await M({ projectId: pFleet.id, title: 'Instalação dos carregadores', dueDate: D(60), owner: 'Logística' });
  await M({ projectId: pFleet.id, title: 'Entrega das viaturas', dueDate: D(180), owner: 'Logística' });
  await M({ projectId: pNorth.id, title: 'Contratação do vendedor regional', dueDate: D(-180), doneDate: D(-170), owner: 'Recursos humanos' });
  await M({ projectId: pNorth.id, title: '15 clientes angariados', dueDate: D(-45), owner: 'Comercial' });
  await M({ projectId: pNorth.id, title: '25 clientes angariados', dueDate: D(30), owner: 'Comercial' });
  for (const [pid, d, desc, kind, amount] of [
    [pB2b.id, -130, 'Consultoria de especificação', 'OPEX', 2400],
    [pB2b.id, -90, 'Desenvolvimento — 1.ª fase', 'CAPEX', 9000],
    [pB2b.id, -30, 'Desenvolvimento — 2.ª fase', 'CAPEX', 6500],
    [pFleet.id, -20, 'Projeto elétrico dos carregadores', 'CAPEX', 3800],
    [pNorth.id, -170, 'Salário e ajudas de custo do vendedor regional', 'OPEX', 21000],
    [pNorth.id, -100, 'Amostras e ações nos clientes', 'OPEX', 9800],
    [pNorth.id, -40, 'Feira do setor no Porto', 'OPEX', 6200],
  ] as Array<[string, number, string, string, number]>)
    await C('projectCosts', { projectId: pid, date: D(d), description: desc, kind, amount });

  // ── investimentos e património ──
  const inv1 = await C('investments', {
    name: 'Duas carrinhas elétricas e carregadores',
    kind: 'SUSTENTABILIDADE',
    startDate: D(-60),
    capex: 90000,
    cashFlows: [16000, 17000, 18000, 18000, 19000, 19000, 20000, 20000],
    residualValue: 12000,
    discountRate: 8,
    status: 'APROVADO',
    owner: 'Logística',
    notes: 'Poupança de combustível e manutenção; apoio do PRR não incluído',
  });
  await C('investments', {
    name: 'Câmara de frio para vinhos premium',
    kind: 'EXPANSAO',
    startDate: D(90),
    capex: 35000,
    cashFlows: [9000, 11000, 12000, 12000, 12000],
    residualValue: 3000,
    discountRate: 9,
    status: 'EM_ANALISE',
    owner: 'Gestor de marca',
  });
  await C('investments', {
    name: 'Painéis fotovoltaicos no armazém (60 kWp)',
    kind: 'EFICIENCIA',
    startDate: D(150),
    capex: 48000,
    cashFlows: Array.from({ length: 12 }, () => 8200),
    discountRate: 7,
    status: 'EM_ANALISE',
    owner: 'Gerência',
    notes: 'Autoconsumo de cerca de 70% da eletricidade',
  });
  await C('investments', {
    name: 'Portal B2B',
    kind: 'DIGITAL',
    startDate: D(-150),
    capex: 18000,
    cashFlows: [8000, 12000, 14000, 14000],
    discountRate: 10,
    status: 'EM_EXECUCAO',
    actualCapex: 15500,
    owner: 'Sistemas',
  });
  await C('investments', {
    name: 'Aquisição de distribuidor local em Viseu',
    kind: 'AQUISICAO',
    startDate: D(200),
    capex: 220000,
    cashFlows: [30000, 38000, 45000, 50000, 52000, 54000],
    residualValue: 120000,
    discountRate: 11,
    status: 'EM_ANALISE',
    owner: 'Gerência',
  });
  await C('properties', {
    name: 'Armazém central e sede',
    kind: 'ARMAZEM',
    use: 'USO_PROPRIO',
    address: 'Zona Industrial, Lote 12, Leiria',
    areaM2: 2400,
    acquisitionDate: `${y - 12}-03-01`,
    acquisitionValue: 380000,
    marketValue: 520000,
    valuationDate: `${y - 1}-12-31`,
    annualCosts: 6500,
    imi: 1900,
  });
  await C('properties', {
    name: 'Fração de escritório arrendada',
    kind: 'ESCRITORIO',
    use: 'ARRENDADO_A_TERCEIROS',
    address: 'Rua Comercial, 8, Leiria',
    areaM2: 110,
    acquisitionDate: `${y - 7}-07-01`,
    acquisitionValue: 95000,
    marketValue: 135000,
    valuationDate: `${y - 1}-12-31`,
    annualRent: 7800,
    annualCosts: 600,
    imi: 380,
  });
  await C('properties', {
    name: 'Terreno para expansão',
    kind: 'TERRENO',
    use: 'DEVOLUTO',
    address: 'Zona Industrial, Lote 14, Leiria',
    areaM2: 3000,
    acquisitionDate: `${y - 3}-02-01`,
    acquisitionValue: 60000,
    marketValue: 75000,
    valuationDate: `${y - 1}-12-31`,
    imi: 250,
  });

  // ── reuniões e decisões ──
  const mt1 = await C('meetings', {
    body: 'ASSEMBLEIA_GERAL',
    title: `Assembleia geral anual — contas de ${y - 1}`,
    date: `${y}-03-28`,
    location: 'Sede',
    participants: 'Sócios (100% do capital representado)',
    agenda: `1. Relatório de gestão e contas de ${y - 1}\n2. Proposta de aplicação de resultados\n3. Apreciação geral da administração`,
    minutes: `Aprovados por unanimidade o relatório de gestão e as contas de ${y - 1}. Aprovada a aplicação de resultados: 5% para reserva legal e o restante para resultados transitados. Voto de confiança à gerência.`,
    status: 'ATA_APROVADA',
  });
  const mt2 = await C('meetings', {
    body: 'GERENCIA',
    title: 'Reunião de gerência — investimentos',
    date: D(-65),
    location: 'Sede',
    participants: 'Gerentes, diretora financeira',
    agenda: '1. Eletrificação da frota\n2. Portal B2B — ponto de situação\n3. Tesouraria',
    minutes: 'Aprovado o investimento na eletrificação da frota (fase 1). Portal B2B com atraso de 3 semanas.',
    status: 'REALIZADA',
  });
  await C('meetings', {
    body: 'COMISSAO_EXECUTIVA',
    title: 'Revisão mensal de desempenho',
    date: D(7),
    location: 'Sede',
    participants: 'Comissão executiva',
    agenda: '1. Resultados do mês\n2. Scorecard\n3. Riscos e planos de ação\n4. Decisões pendentes',
    status: 'AGENDADA',
  });
  await C('meetings', {
    body: 'GERENCIA',
    title: `Aprovação do orçamento de ${y + 1}`,
    date: D(10),
    location: 'Sede',
    participants: 'Gerentes e diretores',
    agenda: `1. Orçamento de ${y + 1}\n2. Plano de investimentos\n3. Metas do Balanced Scorecard`,
    status: 'AGENDADA',
  });
  const DC = (b: Row) => C('decisions', b);
  await DC({
    title: 'Eletrificação da frota — fase 1',
    kind: 'INVESTIMENTO',
    amount: 90000,
    requestedBy: 'Responsável de logística',
    requestedAt: D(-80),
    dueDate: D(-65),
    approver: 'Gerência',
    status: 'APROVADA',
    decidedAt: D(-65),
    rationale: 'VAL positivo e redução de 30% das emissões da frota',
    meetingId: mt2.id,
    investmentId: inv1.id,
    projectId: pFleet.id,
  });
  await DC({
    title: `Aplicação dos resultados de ${y - 1}`,
    kind: 'SOCIETARIA',
    requestedBy: 'Gerência',
    requestedAt: `${y}-03-01`,
    dueDate: `${y}-03-31`,
    approver: 'Assembleia geral',
    status: 'APROVADA',
    decidedAt: `${y}-03-28`,
    meetingId: mt1.id,
    rationale: 'Reforço dos capitais próprios',
  });
  await DC({
    title: 'Câmara de frio para vinhos premium',
    kind: 'INVESTIMENTO',
    amount: 35000,
    requestedBy: 'Gestor de marca',
    requestedAt: D(-12),
    dueDate: D(15),
    approver: 'Gerência',
    status: 'PENDENTE',
    options: 'A) Comprar (35 000 €)\nB) Alugar espaço refrigerado (600 €/mês)\nC) Adiar 1 ano',
  });
  await DC({
    title: 'Contratação de um técnico comercial para Lisboa',
    kind: 'RH',
    amount: 26000,
    requestedBy: 'Diretor comercial',
    requestedAt: D(-25),
    dueDate: D(-5),
    approver: 'Gerência',
    status: 'PENDENTE',
    options: 'Custo anual estimado com encargos: 26 000 €; objetivo de vendas 180 000 €',
  });
  await DC({
    title: 'Aumento de preços de 3% nas cervejas',
    kind: 'COMERCIAL',
    requestedBy: 'Diretor comercial',
    requestedAt: D(-6),
    dueDate: D(20),
    approver: 'Comissão executiva',
    status: 'PENDENTE',
    options: 'Acompanha o aumento do fornecedor; risco de perda de 2% do volume',
  });
  await DC({
    title: 'Linha de crédito de apoio à tesouraria (100 000 €)',
    kind: 'FINANCEIRA',
    amount: 100000,
    requestedBy: 'Diretora financeira',
    requestedAt: D(-30),
    dueDate: D(30),
    approver: 'Gerência',
    status: 'PENDENTE',
    options: 'Euribor 6M + 1,75%; comissão de abertura 0,5%',
  });
  await DC({
    title: 'Aquisição de distribuidor em Viseu',
    kind: 'ESTRATEGICA',
    amount: 220000,
    requestedBy: 'Gerência',
    requestedAt: D(-90),
    approver: 'Assembleia geral',
    status: 'ADIADA',
    decidedAt: D(-60),
    rationale: 'Aguardar due diligence financeira',
  });
  await DC({
    title: 'Patrocínio do festival de verão',
    kind: 'COMERCIAL',
    amount: 8000,
    requestedBy: 'Marketing',
    requestedAt: D(-150),
    approver: 'Gerência',
    status: 'REJEITADA',
    decidedAt: D(-140),
    rationale: 'Retorno comercial incerto',
  });

  // ── sustentabilidade ──
  for (let i = 23; i >= 0; i--) {
    const p = mAdd(today, -i);
    const mm = Number(p.slice(5, 7));
    const summer = [6, 7, 8, 9].includes(mm) ? 1.25 : [12, 1, 2].includes(mm) ? 1.1 : 1;
    const f = i < 12 ? 0.94 : 1;
    await C('esg', {
      period: p,
      siteId: sHq.id,
      electricityKwh: Math.round(5200 * summer * f),
      renewablePct: i < 12 ? 45 : 30,
      dieselL: Math.round(1650 * summer * f),
      gasolineL: Math.round(120 * f),
      waterM3: Math.round(38 * summer),
      wasteKg: Math.round(2900 * summer),
      recycledKg: Math.round(2900 * summer * (i < 12 ? 0.78 : 0.65)),
      flightKm: mm === 3 || mm === 10 ? 2400 : 0,
      energyCost: Math.round((5200 * summer * f * 0.17 + 1650 * summer * f * 1.62) * 100) / 100,
    });
  }
  for (const s of [
    { date: D(-300), kind: 'DONATIVO', title: 'Donativo ao banco alimentar', beneficiary: 'Banco alimentar regional', amount: 1500, people: 0 },
    { date: D(-210), kind: 'VOLUNTARIADO', title: 'Dia de voluntariado na limpeza da praia', beneficiary: 'Município', hours: 64, people: 16 },
    { date: D(-150), kind: 'PATROCINIO', title: 'Patrocínio da equipa de futebol juvenil', beneficiary: 'Clube desportivo local', amount: 2500, people: 60 },
    { date: D(-90), kind: 'FORMACAO_EXTERNA', title: 'Estágios curriculares da escola profissional', beneficiary: 'Escola profissional', hours: 480, people: 3 },
    { date: D(-30), kind: 'COMUNIDADE', title: 'Cabazes de Natal para famílias carenciadas', beneficiary: 'Junta de freguesia', amount: 900, people: 30 },
  ])
    await C('social', s);
  // obrigações legais já cumpridas este ano (exceto a revisão anual dos riscos, para mostrar um atraso)
  for (const o of CORPORATE) {
    const due = `${y}-${String(o.month).padStart(2, '0')}-${String(o.day).padStart(2, '0')}`;
    if (due < today && o.code !== 'RISCOS')
      await db.execute(
        sql`insert into exec_obligations_done (company_id, key, done_at, user_id) values (${companyId}, ${`${o.code}:${y - (o.offset ?? 0)}`}, ${new Date(`${addDays(due, -3)}T10:00:00Z`)}, ${user.id}) on conflict do nothing`,
      );
  }
  await C('reports', {
    title: 'Relatório trimestral para o banco',
    sections: ['summary', 'results', 'balance', 'cash', 'ratios'],
    period: 'TRIMESTRE',
    audience: 'Banco financiador',
  });
  return { ok: true };
}
