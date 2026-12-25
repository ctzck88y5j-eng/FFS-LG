/** Configuração de impressão dos documentos da empresa */
export interface PrintSettings {
  /** classico (cores suaves), moderno (faixa de cor no título) ou simples (preto e branco, sem fundos) */
  layout: 'classico' | 'moderno' | 'simples';
  /** cor de destaque (#rrggbb) dos layouts clássico e moderno */
  color: string;
  /** texto de proteção de dados (RGPD) nos documentos emitidos a clientes */
  showRgpd: boolean;
  rgpdText: string;
  /** menção da data em que os bens foram colocados à disposição do adquirente (art. 36.º, n.º 5, al. f) do CIVA) */
  showGoods: boolean;
  goodsText: string;
  /** a menção dos bens também nas guias */
  goodsOnGuides: boolean;
  /** texto livre no fim dos documentos (ex.: condições de venda) */
  footerText: string;
}

export const DEFAULT_RGPD_TEXT =
  'Proteção de dados (RGPD): os dados pessoais constantes deste documento são tratados por {empresa}, NIF {nif}, ' +
  'apenas para faturação, gestão da relação comercial e cumprimento de obrigações legais (Regulamento (UE) 2016/679), ' +
  'e conservados durante o prazo legal de 10 anos. Pode exercer os direitos de acesso, retificação, oposição, limitação ' +
  'e apagamento através de {email}, e apresentar reclamação à CNPD (www.cnpd.pt).';

export const DEFAULT_GOODS_TEXT = 'Os bens e/ou serviços constantes deste documento foram colocados à disposição do adquirente em {data}.';

export const DEFAULT_PRINT: PrintSettings = {
  layout: 'classico',
  color: '',
  showRgpd: true,
  rgpdText: '',
  showGoods: true,
  goodsText: '',
  goodsOnGuides: false,
  footerText: '',
};

export function printSettingsOf(c: { printSettings?: unknown }): PrintSettings {
  return { ...DEFAULT_PRINT, ...((c.printSettings ?? {}) as Partial<PrintSettings>) };
}

/** Substitui {empresa}, {nif}, {email}, {telefone}, {data} nos textos */
export function fillText(t: string, v: Record<string, string>) {
  return t.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? v[k] : m));
}
