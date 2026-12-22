import { securityHeader, type AtCredentials } from './at-soap';

/**
 * Webservice de comunicação de séries documentais da AT (Decreto-Lei n.º 28/2019 e Portaria n.º 195/2020):
 * registarSerie, finalizarSerie, anularSerie e consultarSeries. A resposta do registo traz o código de validação
 * da série, que forma o ATCUD de cada documento (código-número sequencial).
 *
 * NOTA: tal como os outros webservices, a ligação real tem de ser validada primeiro no ambiente de testes da AT.
 */
export const AT_SERIES_URLS = {
  TEST: 'https://servicos.portaldasfinancas.gov.pt:722/SeriesWSService',
  PRODUCTION: 'https://servicos.portaldasfinancas.gov.pt:422/SeriesWSService',
};

/** Classe do documento na AT: SI faturação, MG movimentação de bens, WD conferência, PY recibos */
export function docClass(type: string) {
  if (['FT', 'FS', 'FR', 'NC', 'ND'].includes(type)) return 'SI';
  if (['GT', 'GR', 'GA', 'GC', 'GD'].includes(type)) return 'MG';
  if (type === 'RC') return 'PY';
  return 'WD';
}
export const DOC_CLASSES: Record<string, string> = { SI: 'Faturação', MG: 'Movimentação de bens', WD: 'Conferência', PY: 'Recibos' };
export const SERIES_KINDS: Record<string, string> = { N: 'Normal', F: 'Formação', R: 'Recuperação' };

const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
const el = (n: string, v: unknown) => `<${n}>${esc(v)}</${n}>`;

export type SeriesInfo = { code: string; documentType: string; seriesKind: string; startNumber: number; startDate: string; validationCode?: string | null };

export function registerBody(s: SeriesInfo, certNumber: string) {
  return (
    `<at:registarSerie xmlns:at="http://at.gov.pt/">` +
    el('serie', s.code) +
    el('tipoSerie', s.seriesKind) +
    el('classeDoc', docClass(s.documentType)) +
    el('tipoDoc', s.documentType) +
    el('numInicialSeq', s.startNumber) +
    el('dataInicioPrevUtiliz', s.startDate) +
    el('numCertSWFatur', certNumber || '0') +
    el('meioProcessamento', 'PI') +
    `</at:registarSerie>`
  );
}
export function finalizeBody(s: SeriesInfo, lastNumber: number, justification: string) {
  return (
    `<at:finalizarSerie xmlns:at="http://at.gov.pt/">` +
    el('serie', s.code) +
    el('classeDoc', docClass(s.documentType)) +
    el('tipoDoc', s.documentType) +
    el('codValidacaoSerie', s.validationCode) +
    el('seqUltimoDocEmitido', lastNumber) +
    (justification ? el('justificacao', justification) : '') +
    `</at:finalizarSerie>`
  );
}
export function cancelBody(s: SeriesInfo) {
  return (
    `<at:anularSerie xmlns:at="http://at.gov.pt/">` +
    el('serie', s.code) +
    el('classeDoc', docClass(s.documentType)) +
    el('tipoDoc', s.documentType) +
    el('codValidacaoSerie', s.validationCode) +
    el('motivo', 'ER') +
    el('declaracaoNaoEmissao', 'true') +
    `</at:anularSerie>`
  );
}
export function seriesEnvelope(body: string, cred: Pick<AtCredentials, 'username' | 'password' | 'atPublicKey'> | null) {
  const header = cred ? securityHeader(cred) : '<!-- cabeçalho WS-Security (utilizador e senha cifrados) acrescentado no envio -->';
  return `<?xml version="1.0" encoding="utf-8"?><S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Header>${header}</S:Header><S:Body>${body}</S:Body></S:Envelope>`;
}

/** Lê o resultado: codResultOper / msgResultOper / codValidacaoSerie / estado (ou um SOAP Fault) */
export function parseSeriesResponse(xml: string) {
  const pick = (tag: string) => xml.match(new RegExp(`<(?:\\w+:)?${tag}>([\\s\\S]*?)</(?:\\w+:)?${tag}>`))?.[1]?.trim();
  const fault = pick('faultstring');
  if (fault) return { ok: false, code: 'FAULT', message: fault, validationCode: undefined, state: undefined };
  const code = pick('codResultOper') ?? '';
  const message = pick('msgResultOper') ?? '';
  const validationCode = pick('codValidacaoSerie');
  // códigos 2xxx = operação bem-sucedida; 4xxx/5xxx = erro de validação ou de sistema
  const ok = /^2\d{3}$/.test(code) || (!code && !!validationCode);
  return { ok, code, message: message || (code ? `Código ${code}` : 'Resposta inesperada da AT'), validationCode, state: pick('estado') };
}

/** Código de validação simulado (8 carateres alfanuméricos), estável para a mesma série */
export function simulatedCode(seed: string) {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  const A = 'BCDFGHJKLMNPQRSTVWXZ23456789';
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += A[h % A.length];
    h = Math.imul(h ^ (i + 7), 2246822519) >>> 0;
  }
  return out;
}
