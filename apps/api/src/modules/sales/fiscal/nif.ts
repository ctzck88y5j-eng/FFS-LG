/**
 * Validação de NIF português (9 dígitos, dígito de controlo módulo 11).
 */
export function isValidPortugueseNif(value: string): boolean {
  const nif = (value ?? '').replace(/\s/g, '');
  if (!/^\d{9}$/.test(nif)) return false;
  if (!/^[1235689]|^45|^7[0-29]|^99/.test(nif)) return false;
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += Number(nif[i]) * (9 - i);
  const mod = sum % 11;
  const check = mod < 2 ? 0 : 11 - mod;
  return check === Number(nif[8]);
}

/** Valida NIF consoante o país: PT com dígito de controlo; restantes apenas formato básico. */
export function isValidTaxId(taxId: string, country = 'PT'): boolean {
  if (country === 'PT') return isValidPortugueseNif(taxId);
  return /^[A-Za-z0-9\-. ]{2,20}$/.test(taxId ?? '');
}
