import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { addDays, ExecCore, iso, num, r2, type Row, todayIso } from './core';

type FType = 'str' | 'text' | 'int' | 'num' | 'date' | 'bool' | 'ref' | 'emp' | 'list' | 'period';
type F = { t: FType; max?: number; req?: boolean; in?: string[]; min?: number; maxv?: number; ref?: string; def?: unknown };
type Entity = {
  label: string;
  fields: Record<string, F>;
  /** ordenação: campo (prefixo - para descendente) */
  order: string;
  numbered?: boolean;
  /** pesquisa de texto nestes campos */
  search?: string[];
  /** campo de data para filtros por ano / intervalo */
  dateField?: string;
  /** campo que dá o nome do registo (para as ligações entre áreas) */
  name?: string;
};

const S = (max = 200, extra: Partial<F> = {}): F => ({ t: 'str', max, ...extra });
const T: F = { t: 'text' };
const N: F = { t: 'num' };
const D: F = { t: 'date' };
const B: F = { t: 'bool' };
const E = (vals: string[], def?: string, req = true): F => ({ t: 'str', max: 30, in: vals, def: def ?? vals[0], req });
const R = (ref: string, req = false): F => ({ t: 'ref', ref, req });
const I = (min: number, maxv: number, def?: number): F => ({ t: 'int', min, maxv, def });
const LVL = I(1, 5, 3);

export const PERSPECTIVES = ['FINANCEIRA', 'CLIENTES', 'PROCESSOS', 'APRENDIZAGEM'];
export const RISK_CATS = ['FINANCEIRO', 'COMERCIAL', 'OPERACIONAL', 'FORNECEDORES', 'TECNOLOGICO', 'LEGAL', 'ESTRATEGICO', 'AMBIENTAL'];

export const ENTITIES: Record<string, Entity> = {
  // ── gestão empresarial ──
  entities: {
    label: 'Empresas e participações',
    name: 'name',
    order: 'name',
    search: ['name', 'taxId'],
    fields: {
      name: S(200, { req: true }),
      taxId: S(20),
      kind: E(['MAE', 'SUBSIDIARIA', 'ASSOCIADA', 'PARTICIPADA', 'EMPREENDIMENTO_CONJUNTO', 'SUCURSAL']),
      parentId: R('entities'),
      ownershipPct: N,
      votingPct: N,
      consolidation: E(['INTEGRAL', 'EQUIVALENCIA', 'CUSTO', 'NAO_CONSOLIDA'], 'INTEGRAL'),
      country: S(60, { def: 'Portugal' }),
      activity: S(200),
      cae: S(10),
      shareCapital: N,
      acquisitionDate: D,
      acquisitionCost: N,
      /** é a empresa deste ERP: os valores vêm da contabilidade */
      isCurrent: B,
      dividendsReceived: N,
      notes: T,
    },
  },
  entityFinancials: {
    label: 'Contas anuais das participadas',
    order: '-year',
    fields: {
      entityId: R('entities', true),
      year: I(1990, 2100),
      revenue: N,
      ebitda: N,
      ebit: N,
      netIncome: N,
      totalAssets: N,
      equity: N,
      netDebt: N,
      employees: N,
      intercompanySales: N,
    },
  },
  sites: {
    label: 'Estabelecimentos',
    name: 'name',
    order: 'name',
    search: ['name', 'city'],
    fields: {
      name: S(150, { req: true }),
      kind: E(['SEDE', 'LOJA', 'ARMAZEM', 'ESCRITORIO', 'FABRICA', 'FILIAL', 'OUTRO']),
      entityId: R('entities'),
      unitId: R('units'),
      address: S(250),
      city: S(100),
      postalCode: S(10),
      areaM2: N,
      employees: N,
      ownership: E(['PROPRIO', 'ARRENDADO', 'LEASING', 'CEDIDO'], 'PROPRIO'),
      monthlyRent: N,
      revenueTarget: N,
      openedAt: D,
      manager: S(100),
      active: { t: 'bool', def: true },
    },
  },
  units: {
    label: 'Unidades de negócio',
    name: 'name',
    order: 'code',
    search: ['code', 'name'],
    fields: {
      code: S(20, { req: true }),
      name: S(150, { req: true }),
      entityId: R('entities'),
      manager: S(100),
      /** códigos dos centros de lucro/custo do Controlo de gestão que pertencem a esta unidade */
      centerCodes: { t: 'list' },
      revenueTarget: N,
      ebitdaTarget: N,
      description: T,
    },
  },
  respCenters: {
    label: 'Centros de responsabilidade',
    name: 'name',
    order: 'code',
    fields: {
      code: S(20, { req: true }),
      name: S(150, { req: true }),
      kind: E(['CUSTO', 'PROVEITO', 'RESULTADO', 'INVESTIMENTO']),
      unitId: R('units'),
      manager: S(100),
      /** código do centro no Controlo de gestão (para os valores reais) */
      centerCode: S(20),
      budget: N,
      parentId: R('respCenters'),
    },
  },
  // ── planeamento estratégico ──
  plans: {
    label: 'Plano estratégico',
    name: 'title',
    order: '-fromYear',
    fields: {
      title: S(200, { req: true }),
      fromYear: I(2000, 2100),
      toYear: I(2000, 2100),
      vision: T,
      mission: T,
      values: T,
      ambition: T,
      status: E(['RASCUNHO', 'APROVADO', 'EM_EXECUCAO', 'CONCLUIDO'], 'EM_EXECUCAO'),
    },
  },
  objectives: {
    label: 'Objetivos empresariais',
    name: 'title',
    order: 'perspective',
    search: ['title', 'owner'],
    fields: {
      planId: R('plans'),
      perspective: E(PERSPECTIVES),
      title: S(200, { req: true }),
      description: T,
      owner: S(100),
      weight: N,
      dueDate: D,
      status: E(['NAO_INICIADO', 'EM_CURSO', 'EM_RISCO', 'ATINGIDO', 'FALHADO'], 'EM_CURSO'),
      progress: I(0, 100, 0),
    },
  },
  kpis: {
    label: 'KPIs e OKRs',
    name: 'name',
    order: 'perspective',
    search: ['name', 'code', 'owner'],
    fields: {
      code: S(20),
      name: S(150, { req: true }),
      kind: E(['KPI', 'KR']),
      perspective: E(PERSPECTIVES),
      objectiveId: R('objectives'),
      /** métrica calculada pelo ERP (vazio = valor manual) */
      metric: S(40),
      unit: S(20),
      direction: E(['SUBIR', 'DESCER'], 'SUBIR'),
      baseline: N,
      target: N,
      /** margem de tolerância para "atenção" (%) */
      tolerancePct: { t: 'num', def: 10 },
      frequency: E(['MENSAL', 'TRIMESTRAL', 'ANUAL'], 'MENSAL'),
      owner: S(100),
      manualValue: N,
    },
  },
  kpiValues: {
    label: 'Valores de KPIs',
    order: '-period',
    fields: { kpiId: R('kpis', true), period: { t: 'period', req: true }, value: N, target: N, comment: S(300) },
  },
  actions: {
    label: 'Planos de ação',
    name: 'title',
    order: 'dueDate',
    numbered: true,
    search: ['title', 'owner'],
    dateField: 'dueDate',
    fields: {
      title: S(200, { req: true }),
      origin: E(['OBJETIVO', 'RISCO', 'AUDITORIA', 'SWOT', 'DECISAO', 'OUTRO'], 'OBJETIVO'),
      objectiveId: R('objectives'),
      riskId: R('risks'),
      projectId: R('projects'),
      owner: S(100),
      startDate: D,
      dueDate: D,
      cost: N,
      status: E(['PLANEADA', 'EM_CURSO', 'CONCLUIDA', 'ATRASADA', 'CANCELADA'], 'PLANEADA'),
      progress: I(0, 100, 0),
      notes: T,
    },
  },
  swot: {
    label: 'Análise SWOT',
    order: 'kind',
    fields: {
      planId: R('plans'),
      kind: E(['FORCA', 'FRAQUEZA', 'OPORTUNIDADE', 'AMEACA']),
      text: S(300, { req: true }),
      impact: LVL,
      notes: T,
    },
  },
  // ── riscos ──
  risks: {
    label: 'Riscos',
    name: 'title',
    order: 'category',
    numbered: true,
    search: ['title', 'owner', 'cause'],
    fields: {
      category: E(RISK_CATS),
      title: S(200, { req: true }),
      cause: T,
      consequence: T,
      probability: LVL,
      impact: LVL,
      residualProbability: I(1, 5, 2),
      residualImpact: I(1, 5, 2),
      owner: S(100),
      mitigation: T,
      contingency: T,
      trigger: S(300),
      exposure: N,
      status: E(['ATIVO', 'MITIGADO', 'ACEITE', 'FECHADO'], 'ATIVO'),
      reviewDate: D,
    },
  },
  // ── governance & compliance ──
  bodies: {
    label: 'Órgãos sociais',
    name: 'name',
    order: 'body',
    fields: {
      body: E(['ASSEMBLEIA_GERAL', 'GERENCIA', 'CONSELHO_ADMINISTRACAO', 'CONSELHO_FISCAL', 'FISCAL_UNICO', 'COMISSAO_EXECUTIVA', 'SECRETARIO']),
      name: S(150, { req: true }),
      role: S(80),
      independent: B,
      executive: B,
      gender: E(['', 'F', 'M'], '', false),
      startDate: D,
      endDate: D,
      notes: S(300),
    },
  },
  contracts: {
    label: 'Contratos empresariais',
    name: 'title',
    order: 'endDate',
    numbered: true,
    search: ['title', 'counterparty'],
    dateField: 'endDate',
    fields: {
      title: S(200, { req: true }),
      counterparty: S(200),
      kind: E(['CLIENTE', 'FORNECEDOR', 'ARRENDAMENTO', 'SERVICOS', 'FINANCIAMENTO', 'PARCERIA', 'LICENCIAMENTO', 'SOCIETARIO', 'OUTRO']),
      annualValue: N,
      startDate: D,
      endDate: D,
      autoRenew: B,
      noticeDays: { t: 'int', min: 0, maxv: 3650, def: 90 },
      owner: S(100),
      status: E(['ATIVO', 'EM_NEGOCIACAO', 'TERMINADO', 'SUSPENSO'], 'ATIVO'),
      notes: T,
    },
  },
  licenses: {
    label: 'Licenças e certificações',
    name: 'name',
    order: 'expires',
    search: ['name', 'issuer'],
    fields: {
      name: S(200, { req: true }),
      kind: E(['LICENCA', 'ALVARA', 'CERTIFICACAO', 'ISO', 'MARCA', 'PATENTE', 'AUTORIZACAO', 'OUTRO']),
      issuer: S(150),
      number: S(60),
      siteId: R('sites'),
      issued: D,
      expires: D,
      cost: N,
      owner: S(100),
      notes: T,
    },
  },
  insurance: {
    label: 'Seguros empresariais',
    name: 'name',
    order: 'renewal',
    fields: {
      name: S(150, { req: true }),
      kind: E(['ACIDENTES_TRABALHO', 'MULTIRRISCOS', 'RESPONSABILIDADE_CIVIL', 'FROTA', 'MERCADORIAS', 'CREDITO', 'DO_ADMINISTRADORES', 'CIBER', 'SAUDE', 'VIDA', 'OUTRO']),
      insurer: S(150),
      policy: S(60),
      insuredCapital: N,
      premium: N,
      deductible: N,
      startDate: D,
      renewal: D,
      coverage: T,
      broker: S(100),
    },
  },
  audits: {
    label: 'Auditorias internas',
    name: 'title',
    order: '-plannedDate',
    numbered: true,
    dateField: 'plannedDate',
    fields: {
      title: S(200, { req: true }),
      area: S(100),
      scope: T,
      auditor: S(100),
      plannedDate: D,
      doneDate: D,
      rating: E(['', 'SATISFATORIO', 'MELHORIA', 'INSATISFATORIO'], '', false),
      conclusion: T,
      status: E(['PLANEADA', 'EM_CURSO', 'CONCLUIDA'], 'PLANEADA'),
    },
  },
  findings: {
    label: 'Constatações de auditoria',
    name: 'title',
    order: 'dueDate',
    fields: {
      auditId: R('audits', true),
      title: S(200, { req: true }),
      severity: E(['BAIXA', 'MEDIA', 'ALTA', 'CRITICA'], 'MEDIA'),
      recommendation: T,
      owner: S(100),
      dueDate: D,
      status: E(['ABERTA', 'EM_CURSO', 'FECHADA'], 'ABERTA'),
    },
  },
  controls: {
    label: 'Controlo interno',
    name: 'control',
    order: 'process',
    fields: {
      process: E(['VENDAS', 'COMPRAS', 'TESOURARIA', 'STOCKS', 'RH', 'CONTABILIDADE', 'SISTEMAS', 'OUTRO']),
      control: S(200, { req: true }),
      objective: S(300),
      kind: E(['PREVENTIVO', 'DETETIVO', 'CORRETIVO']),
      frequency: E(['DIARIO', 'SEMANAL', 'MENSAL', 'TRIMESTRAL', 'ANUAL', 'POR_OPERACAO'], 'MENSAL'),
      owner: S(100),
      riskId: R('risks'),
      lastTest: D,
      result: E(['NAO_TESTADO', 'EFICAZ', 'DEFICIENTE'], 'NAO_TESTADO'),
      notes: T,
    },
  },
  gdprActivities: {
    label: 'RGPD — atividades de tratamento',
    name: 'activity',
    order: 'activity',
    fields: {
      activity: S(200, { req: true }),
      purpose: S(300),
      legalBasis: E(['CONTRATO', 'OBRIGACAO_LEGAL', 'CONSENTIMENTO', 'INTERESSE_LEGITIMO', 'INTERESSE_VITAL', 'INTERESSE_PUBLICO']),
      subjects: S(200),
      dataCategories: S(300),
      sensitive: B,
      retention: S(150),
      processors: S(300),
      transfers: S(200),
      security: T,
      dpiaRequired: B,
    },
  },
  gdprRequests: {
    label: 'RGPD — pedidos dos titulares',
    name: 'subject',
    order: '-receivedAt',
    numbered: true,
    dateField: 'receivedAt',
    fields: {
      subject: S(150, { req: true }),
      kind: E(['ACESSO', 'RETIFICACAO', 'APAGAMENTO', 'OPOSICAO', 'PORTABILIDADE', 'LIMITACAO', 'VIOLACAO_DADOS']),
      receivedAt: D,
      answeredAt: D,
      status: E(['ABERTO', 'RESPONDIDO', 'RECUSADO'], 'ABERTO'),
      notes: T,
    },
  },
  // ── projetos ──
  projects: {
    label: 'Projetos estratégicos',
    name: 'name',
    order: 'startDate',
    numbered: true,
    search: ['name', 'manager', 'sponsor'],
    fields: {
      code: S(20),
      name: S(200, { req: true }),
      objectiveId: R('objectives'),
      unitId: R('units'),
      sponsor: S(100),
      manager: S(100),
      team: S(300),
      startDate: D,
      endDate: D,
      budget: N,
      capex: N,
      expectedBenefit: N,
      actualBenefit: N,
      status: E(['PROPOSTO', 'APROVADO', 'EM_CURSO', 'SUSPENSO', 'CONCLUIDO', 'CANCELADO'], 'EM_CURSO'),
      progress: I(0, 100, 0),
      health: E(['VERDE', 'AMARELO', 'VERMELHO'], 'VERDE'),
      goals: T,
      results: T,
      description: T,
    },
  },
  milestones: {
    label: 'Marcos',
    name: 'title',
    order: 'dueDate',
    dateField: 'dueDate',
    fields: { projectId: R('projects', true), title: S(200, { req: true }), dueDate: D, doneDate: D, owner: S(100), deliverable: S(300) },
  },
  projectCosts: {
    label: 'Custos de projetos',
    order: '-date',
    dateField: 'date',
    fields: { projectId: R('projects', true), date: D, description: S(200), kind: E(['CAPEX', 'OPEX']), amount: N },
  },
  // ── decisões ──
  meetings: {
    label: 'Reuniões e atas',
    name: 'title',
    order: '-date',
    numbered: true,
    dateField: 'date',
    fields: {
      body: E(['ASSEMBLEIA_GERAL', 'GERENCIA', 'CONSELHO_ADMINISTRACAO', 'COMISSAO_EXECUTIVA', 'DIRECAO', 'COMITE']),
      title: S(200, { req: true }),
      date: D,
      location: S(150),
      participants: S(500),
      agenda: T,
      minutes: T,
      status: E(['AGENDADA', 'REALIZADA', 'ATA_APROVADA'], 'AGENDADA'),
    },
  },
  decisions: {
    label: 'Decisões',
    name: 'title',
    order: '-requestedAt',
    numbered: true,
    search: ['title', 'requestedBy'],
    dateField: 'requestedAt',
    fields: {
      title: S(200, { req: true }),
      kind: E(['INVESTIMENTO', 'FINANCEIRA', 'ESTRATEGICA', 'COMERCIAL', 'RH', 'OPERACIONAL', 'SOCIETARIA']),
      amount: N,
      requestedBy: S(100),
      requestedAt: D,
      dueDate: D,
      approver: S(100),
      status: E(['PENDENTE', 'APROVADA', 'REJEITADA', 'ADIADA'], 'PENDENTE'),
      decidedAt: D,
      rationale: T,
      meetingId: R('meetings'),
      investmentId: R('investments'),
      projectId: R('projects'),
      options: T,
    },
  },
  // ── património e investimentos ──
  properties: {
    label: 'Património imobiliário',
    name: 'name',
    order: 'name',
    fields: {
      name: S(150, { req: true }),
      kind: E(['ARMAZEM', 'ESCRITORIO', 'LOJA', 'TERRENO', 'HABITACAO', 'INDUSTRIAL', 'OUTRO']),
      use: E(['USO_PROPRIO', 'ARRENDADO_A_TERCEIROS', 'DEVOLUTO', 'EM_VENDA']),
      address: S(250),
      areaM2: N,
      acquisitionDate: D,
      acquisitionValue: N,
      marketValue: N,
      valuationDate: D,
      annualRent: N,
      annualCosts: N,
      imi: N,
      mortgage: N,
      notes: T,
    },
  },
  investments: {
    label: 'Projetos de investimento',
    name: 'name',
    order: '-startDate',
    numbered: true,
    fields: {
      name: S(200, { req: true }),
      kind: E(['EXPANSAO', 'SUBSTITUICAO', 'EFICIENCIA', 'DIGITAL', 'SUSTENTABILIDADE', 'AQUISICAO', 'OUTRO']),
      startDate: D,
      capex: N,
      /** fluxos de caixa líquidos anuais estimados (ano 1, 2, …) */
      cashFlows: { t: 'list' },
      residualValue: N,
      discountRate: N,
      status: E(['EM_ANALISE', 'APROVADO', 'EM_EXECUCAO', 'CONCLUIDO', 'REJEITADO'], 'EM_ANALISE'),
      actualCapex: N,
      owner: S(100),
      notes: T,
    },
  },
  // ── sustentabilidade ──
  esg: {
    label: 'Consumos e indicadores ambientais',
    order: '-period',
    fields: {
      period: { t: 'period', req: true },
      siteId: R('sites'),
      electricityKwh: N,
      renewablePct: N,
      naturalGasKwh: N,
      dieselL: N,
      gasolineL: N,
      lpgKg: N,
      waterM3: N,
      wasteKg: N,
      recycledKg: N,
      flightKm: N,
      energyCost: N,
    },
  },
  social: {
    label: 'Responsabilidade social',
    name: 'title',
    order: '-date',
    dateField: 'date',
    fields: {
      date: D,
      kind: E(['DONATIVO', 'VOLUNTARIADO', 'PATROCINIO', 'COMUNIDADE', 'FORMACAO_EXTERNA', 'AMBIENTE', 'OUTRO']),
      title: S(200, { req: true }),
      beneficiary: S(150),
      amount: N,
      hours: N,
      people: N,
      notes: T,
    },
  },
  // ── reporting ──
  reports: {
    label: 'Relatórios personalizados',
    name: 'title',
    order: 'title',
    fields: { title: S(150, { req: true }), sections: { t: 'list' }, period: E(['MES', 'TRIMESTRE', 'ANO', 'ULTIMOS_12M'], 'MES'), audience: S(100), notes: T },
  },
};

function convert(name: string, f: F, v: unknown): unknown {
  if (v === undefined) return undefined;
  if (v === null || v === '') {
    if (f.req) throw bad(`Preencha: ${name}`);
    if (f.t === 'bool') return false;
    if (f.t === 'list') return [];
    if (f.t === 'str' || f.t === 'text') return '';
    return null;
  }
  switch (f.t) {
    case 'str':
    case 'text': {
      const s = String(v).trim();
      if (f.max && s.length > f.max) throw bad(`${name}: máximo ${f.max} caracteres`);
      if (s.length > 20000) throw bad(`${name}: texto demasiado longo`);
      if (f.in && !f.in.includes(s)) throw bad(`${name}: valor inválido`);
      return s;
    }
    case 'int': {
      const n = Number(v);
      if (!Number.isInteger(n)) throw bad(`${name}: número inteiro inválido`);
      if (f.min != null && n < f.min) throw bad(`${name}: mínimo ${f.min}`);
      if (f.maxv != null && n > f.maxv) throw bad(`${name}: máximo ${f.maxv}`);
      return n;
    }
    case 'num': {
      const n = Number(String(v).replace(',', '.'));
      if (!Number.isFinite(n) || Math.abs(n) > 1e13) throw bad(`${name}: número inválido`);
      return n;
    }
    case 'bool':
      return v === true || v === 'true' || v === 1;
    case 'date':
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v)) || Number.isNaN(Date.parse(String(v)))) throw bad(`${name}: data inválida`);
      return String(v);
    case 'period':
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(v))) throw bad(`${name}: período inválido (AAAA-MM)`);
      return String(v);
    case 'ref':
    case 'emp':
      if (!/^[0-9a-f-]{36}$/i.test(String(v))) throw bad(`${name}: identificador inválido`);
      return String(v);
    case 'list': {
      const a = Array.isArray(v) ? v : String(v).split(/[\n;]/);
      // valores numéricos (ex.: fluxos de caixa "15000; 16500,5") passam a número
      const out = a
        .map((x) => (typeof x === 'number' ? x : String(x).trim()))
        .filter((x) => x !== '')
        .map((x) => (typeof x === 'string' && /^-?\d+([.,]\d+)?$/.test(x.replace(/\s/g, '')) ? Number(x.replace(/\s/g, '').replace(',', '.')) : x));
      if (JSON.stringify(out).length > 20000) throw bad(`${name}: demasiado grande`);
      return out;
    }
  }
}

const DAY = 86400000;
const daysTo = (d?: string | null) => (d ? Math.round((Date.parse(String(d).slice(0, 10)) - Date.parse(todayIso())) / DAY) : null);

/** Valor atual líquido, TIR e período de recuperação de um investimento */
export function evalInvestment(capex: number, flows: number[], rate: number, residual = 0) {
  const cf = [...flows];
  if (residual && cf.length) cf[cf.length - 1] += residual;
  const npvAt = (r: number) => -capex + cf.reduce((t, c, i) => t + c / Math.pow(1 + r, i + 1), 0);
  const npv = npvAt(rate / 100);
  let irr: number | null = null;
  if (capex > 0 && cf.some((c) => c > 0)) {
    let lo = -0.99;
    let hi = 5;
    if (npvAt(lo) * npvAt(hi) < 0) {
      for (let k = 0; k < 100; k++) {
        const mid = (lo + hi) / 2;
        if (npvAt(lo) * npvAt(mid) <= 0) hi = mid;
        else lo = mid;
      }
      irr = r2(((lo + hi) / 2) * 100);
    }
  }
  const payback = (disc: boolean) => {
    let acc = -capex;
    for (let i = 0; i < cf.length; i++) {
      const c = disc ? cf[i] / Math.pow(1 + rate / 100, i + 1) : cf[i];
      if (acc + c >= 0) return r2(i + (c ? -acc / c : 0));
      acc += c;
    }
    return null;
  };
  const total = cf.reduce((a, b) => a + b, 0);
  return {
    npv: r2(npv),
    irr,
    payback: payback(false),
    discountedPayback: payback(true),
    roi: capex ? r2(((total - capex) / capex) * 100) : null,
    profitabilityIndex: capex ? r2((npv + capex) / capex) : null,
  };
}

@Injectable()
export class ExecRecordsService {
  constructor(private readonly core: ExecCore) {}

  ent(name: string) {
    const e = ENTITIES[name];
    if (!e) throw notFound('Área');
    return e;
  }

  meta() {
    return Object.fromEntries(
      Object.entries(ENTITIES).map(([k, e]) => [
        k,
        { label: e.label, fields: Object.fromEntries(Object.entries(e.fields).map(([f, s]) => [f, { t: s.t, in: s.in, ref: s.ref, req: !!s.req }])) },
      ]),
    );
  }

  /** Campos calculados de cada área (estado, dias, pontuação…) */
  private derive(name: string, r: Row): Row {
    switch (name) {
      case 'risks': {
        const score = num(r.probability) * num(r.impact);
        const residual = num(r.residualProbability) * num(r.residualImpact);
        return { ...r, score, residualScore: residual, level: score >= 15 ? 'CRITICO' : score >= 9 ? 'ALTO' : score >= 4 ? 'MEDIO' : 'BAIXO' };
      }
      case 'contracts': {
        const d = daysTo(r.endDate);
        const notice = d == null ? null : d - num(r.noticeDays);
        return {
          ...r,
          daysToEnd: d,
          daysToNotice: notice,
          alert: r.status === 'ATIVO' && d != null && (d < 0 ? 'TERMINADO' : notice != null && notice <= 30 ? 'PRE_AVISO' : d <= 90 ? 'A_TERMINAR' : ''),
        };
      }
      case 'licenses':
        return { ...r, daysToExpiry: daysTo(r.expires) };
      case 'insurance':
        return { ...r, daysToRenewal: daysTo(r.renewal) };
      case 'gdprRequests': {
        const due = r.receivedAt ? addDays(String(r.receivedAt), r.kind === 'VIOLACAO_DADOS' ? 3 : 30) : null;
        return { ...r, dueDate: due, overdue: r.status === 'ABERTO' && !!due && due < todayIso() };
      }
      case 'actions':
        return { ...r, late: !!r.dueDate && r.dueDate < todayIso() && !['CONCLUIDA', 'CANCELADA'].includes(r.status) };
      case 'findings':
        return { ...r, late: !!r.dueDate && r.dueDate < todayIso() && r.status !== 'FECHADA' };
      case 'milestones':
        return { ...r, late: !r.doneDate && !!r.dueDate && r.dueDate < todayIso() };
      case 'investments': {
        const flows = (Array.isArray(r.cashFlows) ? r.cashFlows : []).map(num);
        return { ...r, ...evalInvestment(num(r.capex), flows, num(r.discountRate) || 8, num(r.residualValue)) };
      }
      case 'properties': {
        const v = num(r.marketValue) || num(r.acquisitionValue);
        return {
          ...r,
          gain: r2(num(r.marketValue) - num(r.acquisitionValue)),
          grossYield: v ? r2((num(r.annualRent) / v) * 100) : null,
          netYield: v ? r2(((num(r.annualRent) - num(r.annualCosts) - num(r.imi)) / v) * 100) : null,
        };
      }
      case 'decisions':
        return { ...r, overdue: r.status === 'PENDENTE' && !!r.dueDate && r.dueDate < todayIso() };
      default:
        return r;
    }
  }

  async list(companyId: string, name: string, q: Record<string, string>) {
    const e = this.ent(name);
    let rows = (await this.core.records(companyId, name)).map((r) => this.derive(name, r));
    for (const [k, v] of Object.entries(q)) {
      if (!v || !(k in e.fields) || ['q', 'year', 'from', 'to'].includes(k)) continue;
      const vals = v.split(',');
      rows = rows.filter((r) => vals.includes(String(r[k] ?? '')));
    }
    if (q.year && e.dateField) rows = rows.filter((r) => String(r[e.dateField!] ?? '').startsWith(q.year));
    else if (q.year && 'year' in e.fields) rows = rows.filter((r) => String(r.year) === q.year);
    if (q.from && e.dateField) rows = rows.filter((r) => String(r[e.dateField!] ?? '') >= q.from);
    if (q.to && e.dateField) rows = rows.filter((r) => String(r[e.dateField!] ?? '') <= q.to);
    if (q.q) {
      const s = q.q.toLowerCase();
      const cols = e.search ?? (e.name ? [e.name] : []);
      rows = rows.filter((r) =>
        cols.some((c) =>
          String(r[c] ?? '')
            .toLowerCase()
            .includes(s),
        ),
      );
    }
    // nomes dos registos ligados
    const refs = Object.entries(e.fields).filter(([, f]) => f.t === 'ref');
    for (const [k, f] of refs) {
      const re = ENTITIES[f.ref!];
      const names = new Map((await this.core.records(companyId, f.ref!)).map((x) => [x.id, String(x[re.name ?? 'name'] ?? x.title ?? x.name ?? '')]));
      rows = rows.map((r) => ({ ...r, [`${k.replace(/Id$/, '')}Name`]: r[k] ? (names.get(r[k]) ?? '') : '' }));
    }
    const desc = e.order.startsWith('-');
    const key = e.order.replace(/^-/, '');
    rows.sort((a, b) => {
      const x = a[key] ?? '';
      const y = b[key] ?? '';
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'pt');
      return desc ? -c : c;
    });
    return rows;
  }

  async get(companyId: string, name: string, id: string) {
    this.ent(name);
    const [r] = await this.core.rows<Row>(sql`select id, number, data, file_name from exec_records where id = ${id} and company_id = ${companyId} and entity = ${name}`);
    if (!r) throw notFound('Registo');
    return this.derive(name, { ...(r.data ?? {}), id: r.id, number: r.number, fileName: r.file_name });
  }

  private async values(companyId: string, name: string, body: Row, old: Row | null) {
    const e = this.ent(name);
    const out: Row = { ...(old ?? {}) };
    for (const [k, f] of Object.entries(e.fields)) {
      let v = body[k];
      if (v === undefined && !old) v = f.def;
      if (v === undefined && !old && f.req) throw bad(`Preencha: ${k}`);
      const c = convert(k, f, v);
      if (c === undefined) continue;
      if (f.t === 'ref' && c) {
        const [ok] = await this.core.rows(sql`select 1 from exec_records where id = ${c} and company_id = ${companyId} and entity = ${f.ref}`);
        if (!ok) throw bad(`${k}: registo inexistente`);
      }
      out[k] = c;
    }
    // regras próprias
    const ord = (a?: string, b?: string, msg = 'A data de fim é anterior ao início') => {
      if (a && b && b < a) throw bad(msg);
    };
    ord(out.startDate, out.endDate);
    if (name === 'plans' && out.fromYear && out.toYear && out.toYear < out.fromYear) throw bad('O ano final é anterior ao inicial');
    if (name === 'entities') {
      for (const k of ['ownershipPct', 'votingPct']) if (out[k] != null && (out[k] < 0 || out[k] > 100)) throw bad(`${k}: entre 0 e 100`);
      if (old && out.parentId === old.id) throw bad('Uma empresa não pode participar em si própria');
    }
    if (name === 'decisions' && body.status && body.status !== 'PENDENTE' && !out.decidedAt) out.decidedAt = todayIso();
    if (name === 'milestones' && out.doneDate && out.dueDate && out.doneDate > addDays(out.dueDate, 3650)) throw bad('Data de conclusão inválida');
    delete out.id;
    delete out.number;
    delete out.fileName;
    return out;
  }

  async create(ctx: CompanyContext, user: AuthUser, name: string, body: Row) {
    const e = this.ent(name);
    const data = await this.values(ctx.companyId, name, body, null);
    const id = await this.core.db.transaction(async (tx) => {
      let number: number | null = null;
      if (e.numbered) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${ctx.companyId}:exec:${name}`}))`);
        const [{ n }] = await this.core.rows<{ n: number }>(
          sql`select coalesce(max(number), 0)::int + 1 n from exec_records where company_id = ${ctx.companyId} and entity = ${name}`,
          tx,
        );
        number = n;
      }
      const [r] = await this.core.rows<Row>(
        sql`insert into exec_records (company_id, entity, number, data, created_by) values (${ctx.companyId}, ${name}, ${number}, ${JSON.stringify(data)}::jsonb, ${user.id}) returning id`,
        tx,
      );
      return r.id as string;
    });
    await this.core.log(ctx, user, 'create', name, id);
    return this.get(ctx.companyId, name, id);
  }

  async update(ctx: CompanyContext, user: AuthUser, name: string, id: string, body: Row) {
    const old = await this.get(ctx.companyId, name, id);
    const data = await this.values(ctx.companyId, name, body, old);
    await this.core.rows(sql`update exec_records set data = ${JSON.stringify(data)}::jsonb, updated_at = now() where id = ${id} and company_id = ${ctx.companyId}`);
    await this.core.log(ctx, user, 'update', name, id, { fields: Object.keys(body) });
    return this.get(ctx.companyId, name, id);
  }

  async remove(ctx: CompanyContext, user: AuthUser, name: string, id: string) {
    await this.get(ctx.companyId, name, id);
    // não deixa registos órfãos: verifica quem aponta para este
    for (const [en, e] of Object.entries(ENTITIES))
      for (const [k, f] of Object.entries(e.fields))
        if (f.t === 'ref' && f.ref === name) {
          const [used] = await this.core.rows<Row>(sql`select 1 from exec_records where company_id = ${ctx.companyId} and entity = ${en} and data->>${k} = ${id} limit 1`);
          if (used) throw bad(`Está a ser usado em "${e.label}": retire primeiro essa ligação`);
        }
    await this.core.rows(sql`delete from exec_records where id = ${id} and company_id = ${ctx.companyId}`);
    await this.core.log(ctx, user, 'delete', name, id);
    return { ok: true };
  }

  async saveFile(ctx: CompanyContext, user: AuthUser, id: string, b: { name?: string; mime?: string; data?: string }) {
    if (!b?.data || !b.name) throw bad('Ficheiro em falta');
    const buf = Buffer.from(b.data, 'base64');
    if (buf.length > 8 * 1024 * 1024) throw bad('Ficheiro demasiado grande (máximo 8 MB)');
    const [r] = await this.core.rows<Row>(
      sql`update exec_records set file = ${buf}, file_name = ${String(b.name).slice(0, 200)}, file_mime = ${String(b.mime ?? 'application/octet-stream').slice(0, 100)}, updated_at = now()
          where id = ${id} and company_id = ${ctx.companyId} returning entity`,
    );
    if (!r) throw notFound('Registo');
    await this.core.log(ctx, user, 'file', r.entity, id, { name: b.name });
    return { ok: true };
  }

  async file(companyId: string, id: string) {
    const [r] = await this.core.rows<Row>(sql`select file, file_name, file_mime from exec_records where id = ${id} and company_id = ${companyId}`);
    if (!r?.file) throw notFound('Ficheiro');
    return r;
  }
}

/** Valores do relatório de um investimento (usado também nas decisões) */
export const investmentRow = (r: Row) => ({ ...r, ...evalInvestment(num(r.capex), (r.cashFlows ?? []).map(num), num(r.discountRate) || 8, num(r.residualValue)) });
export const isoDate = iso;

@Controller('exec/r')
@Roles('MANAGER')
export class ExecRecordsController {
  constructor(private readonly svc: ExecRecordsService) {}
  @Get('_meta') meta() {
    return this.svc.meta();
  }
  @Post('file/:id') upload(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: { name?: string; mime?: string; data?: string },
  ) {
    return this.svc.saveFile(c, u, id, b);
  }
  @Get('file/:id') async download(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await this.svc.file(c.companyId, id);
    res.setHeader('Content-Type', f.file_mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.file_name || 'ficheiro')}`);
    res.end(f.file);
  }
  @Get(':entity') list(@Company() c: CompanyContext, @Param('entity') entity: string, @Query() q: Record<string, string>) {
    return this.svc.list(c.companyId, entity, q);
  }
  @Get(':entity/:id') get(@Company() c: CompanyContext, @Param('entity') entity: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(c.companyId, entity, id);
  }
  @Post(':entity') create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('entity') entity: string, @Body() b: Row) {
    return this.svc.create(c, u, entity, b ?? {});
  }
  @Put(':entity/:id') update(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('entity') entity: string, @Param('id', ParseUUIDPipe) id: string, @Body() b: Row) {
    return this.svc.update(c, u, entity, id, b ?? {});
  }
  @Delete(':entity/:id') remove(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('entity') entity: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(c, u, entity, id);
  }
}
