import { createSign, createVerify, generateKeyPairSync } from 'node:crypto';

/**
 * Assinatura de documentos (Portaria 363/2010 e Despacho 8632/2014).
 * Mensagem: Data;DataHoraSistema;NúmeroDocumento;TotalComIVA;HashAnterior
 * Algoritmo: RSA-SHA1, chave privada de 1024 bits, resultado em Base64.
 */
export interface HashInput {
  date: string; // AAAA-MM-DD
  systemEntryDate: Date;
  fullNumber: string; // ex.: "FT 2026A/15"
  grossTotal: string; // com 2 casas decimais e ponto
  previousHash: string;
}

/** Data/hora no formato AAAA-MM-DDTHH:MM:SS (hora local de Portugal). */
export function formatSystemEntryDate(d: Date, timeZone = 'Europe/Lisbon'): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}:${g('second')}`;
}

export function buildHashMessage(i: HashInput): string {
  return [i.date, formatSystemEntryDate(i.systemEntryDate), i.fullNumber, i.grossTotal, i.previousHash].join(';');
}

export function signMessage(message: string, privateKeyPem: string): string {
  const s = createSign('RSA-SHA1');
  s.update(message, 'utf8');
  return s.sign(privateKeyPem, 'base64');
}

export function verifySignature(message: string, signature: string, publicKeyPem: string): boolean {
  const v = createVerify('RSA-SHA1');
  v.update(message, 'utf8');
  return v.verify(publicKeyPem, signature, 'base64');
}

/** 4 carateres do hash (posições 1, 11, 21 e 31) impressos no documento. */
export function hashExcerpt(hash: string): string {
  if (!hash) return '';
  return [0, 10, 20, 30].map((i) => hash.charAt(i)).join('');
}

export function generateKeyPair(): { privateKey: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 1024,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  });
  return { privateKey, publicKey };
}
