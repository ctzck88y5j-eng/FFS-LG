import type { ReactNode } from 'react';
import { Route } from 'react-router-dom';
import { lazyNamed } from '../../lib/lazy';

const mDashboard = () => import('./Dashboard');
const PeopleTower = lazyNamed(mDashboard, 'PeopleTower');
const PeopleKpis = lazyNamed(mDashboard, 'PeopleKpis');
const PeopleAlerts = lazyNamed(mDashboard, 'PeopleAlerts');
const mPeople = () => import('./People');
const Employee360 = lazyNamed(mPeople, 'Employee360');
const Contracts = lazyNamed(mPeople, 'Contracts');
const Documents = lazyNamed(mPeople, 'Documents');
const Movements = lazyNamed(mPeople, 'Movements');
const mOrg = () => import('./Org');
const OrgChart = lazyNamed(mOrg, 'OrgChart');
const Departments = lazyNamed(mOrg, 'Departments');
const Positions = lazyNamed(mOrg, 'Positions');
const CostCenters = lazyNamed(mOrg, 'CostCenters');
const Jobs = lazyNamed(mOrg, 'Jobs');
const Candidates = lazyNamed(mOrg, 'Candidates');
const Interviews = lazyNamed(mOrg, 'Interviews');
const Onboarding = lazyNamed(mOrg, 'Onboarding');
const mTime = () => import('./Time');
const Attendance = lazyNamed(mTime, 'Attendance');
const Shifts = lazyNamed(mTime, 'Shifts');
const Rosters = lazyNamed(mTime, 'Rosters');
const Overtime = lazyNamed(mTime, 'Overtime');
const LeaveRequests = lazyNamed(mTime, 'LeaveRequests');
const VacationMap = lazyNamed(mTime, 'VacationMap');
const Balances = lazyNamed(mTime, 'Balances');
const Leaves = lazyNamed(mTime, 'Leaves');
const mPay = () => import('./Pay');
const PayrollHub = lazyNamed(mPay, 'PayrollHub');
const Compensation = lazyNamed(mPay, 'Compensation');
const Bonuses = lazyNamed(mPay, 'Bonuses');
const Benefits = lazyNamed(mPay, 'Benefits');
const Payslips = lazyNamed(mPay, 'Payslips');
const mTalent = () => import('./Talent');
const Goals = lazyNamed(mTalent, 'Goals');
const Reviews = lazyNamed(mTalent, 'Reviews');
const Careers = lazyNamed(mTalent, 'Careers');
const Succession = lazyNamed(mTalent, 'Succession');
const TalentMatrix = lazyNamed(mTalent, 'TalentMatrix');
const TrainingPlan = lazyNamed(mTalent, 'TrainingPlan');
const Competencies = lazyNamed(mTalent, 'Competencies');
const Certifications = lazyNamed(mTalent, 'Certifications');
const mCare = () => import('./Care');
const Satisfaction = lazyNamed(mCare, 'Satisfaction');
const Announcements = lazyNamed(mCare, 'Announcements');
const Recognition = lazyNamed(mCare, 'Recognition');
const Safety = lazyNamed(mCare, 'Safety');
const Expenses = lazyNamed(mCare, 'Expenses');
const Vehicles = lazyNamed(mCare, 'Vehicles');
const Equipment = lazyNamed(mCare, 'Equipment');
const Damages = lazyNamed(mCare, 'Damages');
const TravelAllowances = lazyNamed(mCare, 'TravelAllowances');
const mIntel = () => import('./Intel');
const Costs = lazyNamed(mIntel, 'Costs');
const Productivity = lazyNamed(mIntel, 'Productivity');
const Absenteeism = lazyNamed(mIntel, 'Absenteeism');
const Retention = lazyNamed(mIntel, 'Retention');
const Planning = lazyNamed(mIntel, 'Planning');
const Budget = lazyNamed(mIntel, 'Budget');
const Assistant = lazyNamed(mIntel, 'Assistant');
const Forecasts = lazyNamed(mIntel, 'Forecasts');
const Optimization = lazyNamed(mIntel, 'Optimization');
const Simulations = lazyNamed(mIntel, 'Simulations');
const mCompliance = () => import('./Compliance');
const Legislation = lazyNamed(mCompliance, 'Legislation');
const Obligations = lazyNamed(mCompliance, 'Obligations');
const Policies = lazyNamed(mCompliance, 'Policies');
const Permissions = lazyNamed(mCompliance, 'Permissions');
const Audit = lazyNamed(mCompliance, 'Audit');
const HrSettings = lazyNamed(mCompliance, 'HrSettings');

type Item = { path: string; label: string; element?: ReactNode; to?: string; role?: 'MANAGER' | 'ADMIN' };
type Group = { label: string; items: Item[] };
const M = 'MANAGER' as const;
/** Páginas que já existiam (separadores de /rh), ligadas a partir dos novos grupos */
const old = (tab: string, label: string): Item => ({ path: '', to: `/rh?tab=${tab}`, label, role: M });

/** Menu Recursos humanos: 14 áreas */
export const HR: Group[] = [
  {
    label: '🗼 Dashboard',
    items: [
      { path: 'control-tower', label: '🗼 People Control Tower', element: <PeopleTower />, role: M },
      { path: 'indicadores', label: '📊 Indicadores', element: <PeopleKpis />, role: M },
      { path: 'alertas', label: '🔔 Alertas', element: <PeopleAlerts />, role: M },
    ],
  },
  {
    label: '👥 Colaboradores',
    items: [
      old('colaboradores', '📇 Fichas dos colaboradores'),
      { path: 'colaboradores/360', label: '🧑‍💼 Employee 360°', element: <Employee360 />, role: M },
      { path: 'colaboradores/contratos', label: '📄 Contratos', element: <Contracts />, role: M },
      { path: 'colaboradores/documentos', label: '🗂️ Documentos', element: <Documents />, role: M },
      { path: 'colaboradores/movimentos', label: '🔀 Admissões e saídas', element: <Movements />, role: M },
    ],
  },
  {
    label: '🏢 Organização',
    items: [
      { path: 'organizacao/organograma', label: '🌳 Organograma', element: <OrgChart />, role: M },
      { path: 'organizacao/departamentos', label: '🏬 Departamentos', element: <Departments />, role: M },
      { path: 'organizacao/funcoes', label: '🧩 Funções', element: <Positions />, role: M },
      { path: 'organizacao/centros-custo', label: '🎯 Centros de custo', element: <CostCenters />, role: M },
    ],
  },
  {
    label: '🎯 Recrutamento',
    items: [
      { path: 'recrutamento/vagas', label: '📢 Vagas', element: <Jobs />, role: M },
      { path: 'recrutamento/candidatos', label: '🧑‍🎓 Candidatos', element: <Candidates />, role: M },
      { path: 'recrutamento/entrevistas', label: '🗓️ Entrevistas', element: <Interviews />, role: M },
      { path: 'recrutamento/onboarding', label: '🚀 Onboarding e offboarding', element: <Onboarding />, role: M },
    ],
  },
  {
    label: '⏱️ Tempos e horários',
    items: [
      { path: 'tempos/assiduidade', label: '🕘 Assiduidade', element: <Attendance />, role: M },
      { path: 'tempos/turnos', label: '🔁 Turnos', element: <Shifts />, role: M },
      { path: 'tempos/escalas', label: '📆 Escalas', element: <Rosters />, role: M },
      { path: 'tempos/horas-extra', label: '⏰ Horas extraordinárias', element: <Overtime />, role: M },
    ],
  },
  {
    label: '🏖️ Férias e ausências',
    items: [
      { path: 'ferias/pedidos', label: '📝 Pedidos', element: <LeaveRequests />, role: M },
      { path: 'ferias/mapa', label: '🗺️ Mapa de férias', element: <VacationMap />, role: M },
      { path: 'ferias/saldos', label: '⚖️ Saldos', element: <Balances />, role: M },
      { path: 'ferias/licencas', label: '👶 Licenças', element: <Leaves />, role: M },
      old('ausencias', '🗒️ Registo de ausências'),
    ],
  },
  {
    label: '💰 Salários e benefícios',
    items: [
      { path: 'salarios/processamento', label: '💰 Processamento salarial', element: <PayrollHub />, role: M },
      old('processamento', '🧮 Processar o mês'),
      { path: 'salarios/remuneracoes', label: '💶 Remunerações', element: <Compensation />, role: M },
      { path: 'salarios/premios', label: '🏆 Prémios', element: <Bonuses />, role: M },
      old('comissoes', '📈 Comissões'),
      { path: 'salarios/beneficios', label: '🎁 Benefícios', element: <Benefits />, role: M },
      { path: 'salarios/recibos', label: '🧾 Recibos', element: <Payslips />, role: M },
      old('simulador', '🧪 Simulador salarial'),
      old('parametros', '⚙️ Parâmetros e tabelas IRS'),
    ],
  },
  {
    label: '🚀 Desempenho e talento',
    items: [
      { path: 'talento/objetivos', label: '🎯 Objetivos', element: <Goals />, role: M },
      { path: 'talento/avaliacoes', label: '📋 Avaliações', element: <Reviews />, role: M },
      { path: 'talento/carreiras', label: '🪜 Carreiras', element: <Careers />, role: M },
      { path: 'talento/sucessao', label: '♟️ Sucessão', element: <Succession />, role: M },
      { path: 'talento/matriz', label: '🧭 Talent Matrix', element: <TalentMatrix />, role: M },
    ],
  },
  {
    label: '📚 Formação',
    items: [
      { path: 'formacao/plano', label: '📚 Plano de formação', element: <TrainingPlan />, role: M },
      { path: 'formacao/competencias', label: '🧩 Competências', element: <Competencies />, role: M },
      { path: 'formacao/certificacoes', label: '🎓 Certificações', element: <Certifications />, role: M },
    ],
  },
  {
    label: '💚 Bem-estar',
    items: [
      { path: 'bem-estar/satisfacao', label: '😊 Satisfação', element: <Satisfaction />, role: M },
      { path: 'bem-estar/comunicacao', label: '📣 Comunicação', element: <Announcements />, role: M },
      { path: 'bem-estar/reconhecimento', label: '🏅 Reconhecimento', element: <Recognition />, role: M },
      { path: 'bem-estar/seguranca', label: '🦺 Segurança e saúde', element: <Safety />, role: M },
    ],
  },
  {
    label: '🧾 Despesas e equipamentos',
    items: [
      { path: 'despesas/despesas', label: '🧾 Despesas', element: <Expenses />, role: M },
      { path: 'despesas/viaturas', label: '🚗 Viaturas', element: <Vehicles />, role: M },
      { path: 'despesas/equipamentos', label: '💻 Equipamentos', element: <Equipment />, role: M },
      { path: 'despesas/danos', label: '💥 Danos e acidentes', element: <Damages />, role: M },
      { path: 'despesas/ajudas-custo', label: '✈️ Ajudas de custo', element: <TravelAllowances />, role: M },
    ],
  },
  {
    label: '📊 People Intelligence',
    items: [
      { path: 'intelligence/custos', label: '💶 Custos', element: <Costs />, role: M },
      { path: 'intelligence/produtividade', label: '📈 Produtividade', element: <Productivity />, role: M },
      { path: 'intelligence/absentismo', label: '🤒 Absentismo', element: <Absenteeism />, role: M },
      { path: 'intelligence/retencao', label: '🔁 Retenção', element: <Retention />, role: M },
      { path: 'intelligence/planeamento', label: '🗺️ Planeamento', element: <Planning />, role: M },
      { path: 'intelligence/orcamento', label: '📊 Orçamento', element: <Budget />, role: M },
    ],
  },
  {
    label: '🤖 AI Assistant',
    items: [
      { path: 'ia/assistente', label: '🤖 Assistente RH', element: <Assistant />, role: M },
      { path: 'ia/previsoes', label: '🔮 Previsões', element: <Forecasts />, role: M },
      { path: 'ia/otimizacao', label: '⚙️ Otimização', element: <Optimization />, role: M },
      { path: 'ia/simulacoes', label: '🧪 Simulações', element: <Simulations />, role: M },
    ],
  },
  {
    label: '⚖️ Compliance e configurações',
    items: [
      { path: 'compliance/legislacao', label: '⚖️ Legislação', element: <Legislation />, role: M },
      { path: 'compliance/obrigacoes', label: '📅 Obrigações legais', element: <Obligations />, role: M },
      { path: 'compliance/politicas', label: '📜 Políticas', element: <Policies />, role: M },
      { path: 'compliance/permissoes', label: '🔐 Permissões', element: <Permissions />, role: 'ADMIN' },
      { path: 'compliance/auditoria', label: '🕵️ Auditoria', element: <Audit />, role: M },
      { path: 'compliance/regras', label: '🛠️ Regras e automatismos', element: <HrSettings />, role: M },
    ],
  },
];

export const HR_MENU = HR.map((g) => ({
  label: g.label,
  children: g.items.map((i) => ({ to: i.to ?? `/rh/${i.path}`, label: i.label, role: i.role })),
}));

export function hrRoutes() {
  return HR.flatMap((g) => g.items.filter((i) => i.element).map((i) => <Route key={i.path} path={`rh/${i.path}`} element={i.element} />));
}
