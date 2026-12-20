import { constants, createCipheriv, createHash, publicEncrypt, randomBytes } from 'node:crypto';
import https from 'node:https';

/**
 * Cliente dos webservices da AT (comunicação de faturas e de documentos de transporte).
 *
 * Autenticação WS-Security conforme os manuais da AT: uma chave simétrica Ks (AES-128) gerada por pedido
 * cifra a senha e a data de criação; a própria Ks vai cifrada com a chave pública da AT (RSA) no Nonce.
 * A ligação é TLS mútuo com o certificado de cliente emitido pela AT ao produtor do software.
 *
 * NOTA: a ligação real tem de ser validada primeiro no ambiente de testes da AT, com o certificado e a
 * chave pública fornecidos pela AT. Até lá, use o ambiente "Simulação".
 */

export const AT_URLS = {
  TEST: {
    invoice: 'https://servicos.portaldasfinancas.gov.pt:700/fatcorews/ws/',
    transport: 'https://servicos.portaldasfinancas.gov.pt:701/sgdtws/documentosTransporte',
  },
  PRODUCTION: {
    invoice: 'https://servicos.portaldasfinancas.gov.pt:400/fatcorews/ws/',
    transport: 'https://servicos.portaldasfinancas.gov.pt:401/sgdtws/documentosTransporte',
  },
};

export type AtCredentials = { username: string; password: string; atPublicKey: string; pfx: Buffer; pfxPassword: string };

const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const el = (name: string, v: unknown) => `<${name}>${esc(v)}</${name}>`;
const aes = (data: Buffer | string, k: Buffer) => {
  const c = createCipheriv('aes-128-ecb', k, null);
  return Buffer.concat([c.update(data), c.final()]).toString('base64');
};

/** Cabeçalho WS-Security da AT */
export function securityHeader(cred: Pick<AtCredentials, 'username' | 'password' | 'atPublicKey'>, now = new Date()) {
  const ks = randomBytes(16);
  const created = now.toISOString();
  const nonce = publicEncrypt({ key: cred.atPublicKey, padding: constants.RSA_PKCS1_PADDING }, ks).toString('base64');
  const digest = aes(
    createHash('sha1')
      .update(Buffer.concat([ks, Buffer.from(created), Buffer.from(cred.password)]))
      .digest(),
    ks,
  );
  return (
    `<wss:Security xmlns:wss="http://schemas.xmlsoap.org/ws/2002/12/secext"><wss:UsernameToken>` +
    el('wss:Username', cred.username) +
    `<wss:Password Digest="${digest}">${aes(cred.password, ks)}</wss:Password>` +
    el('wss:Nonce', nonce) +
    el('wss:Created', aes(created, ks)) +
    `</wss:UsernameToken></wss:Security>`
  );
}

type Addr = { address?: string; city?: string; postalCode?: string; country?: string };
const addr = (tag: string, a: Addr) =>
  `<${tag}>${el('Addressdetail', (a.address || 'Desconhecido').slice(0, 100))}${el('City', (a.city || 'Desconhecido').slice(0, 50))}${el('PostalCode', a.postalCode || '0000-000')}${el('Country', a.country || 'PT')}</${tag}>`;
const qty = (v: unknown) => Number(v ?? 0).toFixed(2);

export type AtDoc = {
  documentType: string;
  fullNumber: string;
  atcud: string;
  status: string;
  date: string;
  systemEntryDate: Date;
  customerTaxId: string;
  customerName: string;
  customerAddress: string;
  customerCity: string;
  customerPostalCode: string;
  customerCountry: string;
  netTotal: string;
  taxTotal: string;
  grossTotal: string;
  shipFrom: unknown;
  shipTo: unknown;
  movementStartTime: Date | null;
  vehiclePlate: string;
  lines: Array<{
    description: string;
    quantity: string;
    unit: string;
    unitPrice: string;
    netAmount: string;
    taxCode: string;
    taxRegion: string;
    taxPercentage: string;
    exemptionCode: string | null;
    exemptionReason: string | null;
  }>;
};
export type AtCompany = { taxId: string; name: string; address: string; city: string; postalCode: string; country: string };

/** Corpo do pedido de comunicação de documento de transporte (sgdtws) */
export function transportBody(c: AtCompany, d: AtDoc) {
  const to = (d.shipTo ?? {}) as Addr;
  const from = (d.shipFrom ?? {}) as Addr;
  return (
    `<doc:envioDocumentoTransporteRequestElem xmlns:doc="https://servicos.portaldasfinancas.gov.pt/sgdtws/documentosTransporte/">` +
    el('TaxRegistrationNumber', c.taxId) +
    el('CompanyName', c.name) +
    addr('CompanyAddress', c) +
    el('DocumentNumber', d.fullNumber) +
    el('ATCUD', d.atcud) +
    el('MovementStatus', d.status === 'A' ? 'A' : 'N') +
    el('MovementDate', d.date) +
    el('MovementType', d.documentType) +
    el('CustomerTaxID', d.customerTaxId) +
    addr('CustomerAddress', { address: d.customerAddress, city: d.customerCity, postalCode: d.customerPostalCode, country: d.customerCountry }) +
    el('CustomerName', d.customerName) +
    addr('AddressTo', to) +
    addr('AddressFrom', from) +
    el('MovementStartTime', (d.movementStartTime ?? d.systemEntryDate).toISOString().slice(0, 19)) +
    (d.vehiclePlate ? el('VehicleID', d.vehiclePlate) : '') +
    d.lines
      .map(
        (l) =>
          `<Line>${el('ProductDescription', l.description.slice(0, 200))}${el('Quantity', qty(l.quantity))}${el('UnitOfMeasure', l.unit)}${el('UnitPrice', qty(l.unitPrice))}</Line>`,
      )
      .join('') +
    `</doc:envioDocumentoTransporteRequestElem>`
  );
}

/** Corpo do pedido de comunicação de fatura (fatcorews RegisterInvoice) */
export function invoiceBody(c: AtCompany, d: AtDoc) {
  const credit = d.documentType === 'NC';
  return (
    `<fat:RegisterInvoiceElem xmlns:fat="http://servicos.portaldasfinancas.gov.pt/faturas/">` +
    el('TaxRegistrationNumber', c.taxId) +
    el('InvoiceNo', d.fullNumber) +
    el('InvoiceDate', d.date) +
    el('InvoiceType', d.documentType) +
    el('InvoiceStatus', d.status === 'A' ? 'A' : 'N') +
    el('CustomerTaxID', d.customerTaxId) +
    d.lines
      .map(
        (l) =>
          `<Line>${el('TaxPointDate', d.date)}${el(credit ? 'CreditAmount' : 'DebitAmount', qty(l.netAmount))}` +
          `<Tax>${el('TaxType', 'IVA')}${el('TaxCountryRegion', l.taxRegion || 'PT')}${el('TaxPercentage', qty(l.taxPercentage))}</Tax>` +
          (l.exemptionCode ? el('TaxExemptionReason', (l.exemptionReason ?? '').slice(0, 60)) : '') +
          `</Line>`,
      )
      .join('') +
    `<DocumentTotals>${el('TaxPayable', qty(d.taxTotal))}${el('NetTotal', qty(d.netTotal))}${el('GrossTotal', qty(d.grossTotal))}</DocumentTotals>` +
    `</fat:RegisterInvoiceElem>`
  );
}

export function envelope(header: string, body: string) {
  return `<?xml version="1.0" encoding="utf-8"?><S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Header>${header}</S:Header><S:Body>${body}</S:Body></S:Envelope>`;
}

/** Lê ReturnCode / ReturnMessage / ATDocCodeID (ou um SOAP Fault) da resposta */
export function parseResponse(xml: string) {
  const pick = (tag: string) => xml.match(new RegExp(`<(?:\\w+:)?${tag}>([\\s\\S]*?)</(?:\\w+:)?${tag}>`))?.[1]?.trim();
  const fault = pick('faultstring');
  if (fault) return { ok: false, code: 'FAULT', message: fault, atCode: undefined };
  const code = pick('ReturnCode') ?? '';
  const message = pick('ReturnMessage') ?? '';
  const atCode = pick('ATDocCodeID');
  // Código 0 = sucesso; nas guias, -100 também pode vir com aviso. Sem código = resposta inesperada.
  return { ok: code === '0', code, message: message || (code ? `Código ${code}` : 'Resposta inesperada da AT'), atCode };
}

export function post(url: string, xml: string, cred: AtCredentials, timeoutMs = 30_000) {
  return new Promise<string>((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: 'POST',
        pfx: cred.pfx,
        passphrase: cred.pfxPassword,
        timeout: timeoutMs,
        headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: '""', 'Content-Length': Buffer.byteLength(xml) },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      },
    );
    req.on('timeout', () => req.destroy(new Error('A AT não respondeu a tempo')));
    req.on('error', reject);
    req.end(xml);
  });
}
