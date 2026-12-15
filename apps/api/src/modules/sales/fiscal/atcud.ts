/** ATCUD = CódigoValidaçãoSérie-NúmeroSequencial (Portaria 195/2020). */
export function buildAtcud(validationCode: string, number: number): string {
  return `${validationCode}-${number}`;
}

/** Identificação da série: sem espaços nem "/" (formato SAF-T "TIPO SERIE/NUM"). */
export function isValidSeriesCode(code: string): boolean {
  return /^[A-Za-z0-9_\-.]{1,20}$/.test(code ?? '');
}

export function buildFullNumber(type: string, seriesCode: string, number: number): string {
  return `${type} ${seriesCode}/${number}`;
}

/** Código de validação AT: pelo menos 8 carateres alfanuméricos. */
export function isValidValidationCode(code: string): boolean {
  return /^[A-Za-z0-9]{8,}$/.test(code ?? '');
}
