import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Validação do ficheiro SAF-T (PT) contra o esquema oficial da AT (XSD 1.04_01).
 * O XSD vem do Portal das Finanças (com as poucas construções inválidas comentadas, para os validadores).
 */
let xsd: string | null = null;
function schema() {
  if (xsd) return xsd;
  const candidates = [join(process.cwd(), 'assets', 'saftpt1.04_01.xsd'), resolve(__dirname, '../../../../assets/saftpt1.04_01.xsd')];
  const p = candidates.find((c) => existsSync(c));
  if (!p) throw new Error('Esquema SAF-T (XSD) não encontrado');
  xsd = readFileSync(p, 'latin1').replace(/encoding="[^"]+"/i, 'encoding="UTF-8"');
  return xsd;
}

export async function validateSaft(xml: string) {
  const { validateXML } = await import('xmllint-wasm');
  const r = await validateXML({ xml: [{ fileName: 'saft.xml', contents: xml }], schema: [{ fileName: 'saftpt1.04_01.xsd', contents: schema() }] });
  return {
    valid: r.valid,
    errors: r.errors.slice(0, 50).map((e) => ({ line: e.loc?.lineNumber ?? null, message: e.message.replace(/^.*?Schemas validity error : /, '').trim() })),
  };
}
