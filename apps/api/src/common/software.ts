import { config } from '../config';
import type { Database } from '../database/database.module';
import { platformSettings } from '../database/schema';

export interface SoftwareInfo {
  name: string;
  version: string;
  producerName: string;
  producerTaxId: string;
  /** N.º de certificado atribuído pela AT ("0" enquanto não certificado) */
  certificateNumber: string;
}

let current: SoftwareInfo = { ...config.software, producerName: '' };

/**
 * Dados do produtor do software. Os valores gravados no painel da plataforma prevalecem
 * sobre as variáveis de ambiente (SOFTWARE_NAME, SOFTWARE_PRODUCER_TAX_ID, AT_CERTIFICATE_NUMBER).
 */
export const software = (): SoftwareInfo => current;

export async function loadSoftware(db: Database) {
  const [s] = await db.select().from(platformSettings);
  current = {
    name: s?.softwareName || config.software.name,
    version: config.software.version,
    producerName: s?.producerName || '',
    producerTaxId: s?.producerTaxId || config.software.producerTaxId,
    certificateNumber: s?.certificateNumber || config.software.certificateNumber,
  };
  return current;
}
