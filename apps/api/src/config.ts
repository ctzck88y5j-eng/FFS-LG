import 'dotenv/config';

const bool = (v: string | undefined, d: boolean) => (v == null || v === '' ? d : ['1', 'true', 'yes'].includes(v.toLowerCase()));

export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://erp:erp@localhost:5432/erp',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-secret-change-me',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '12h',
  /** Chave da Google Maps Platform (Routes API) para otimizar os mapas de entregas; opcional */
  googleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY || undefined,
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  /** Chave privada RSA usada na assinatura dos documentos */
  signingKeyPath: process.env.SIGNING_KEY_PATH ?? './keys/private.pem',
  /** Versão da chave (HashControl no SAF-T) */
  signingKeyVersion: process.env.SIGNING_KEY_VERSION ?? '1',
  software: {
    name: process.env.SOFTWARE_NAME ?? 'To Mate',
    version: process.env.SOFTWARE_VERSION ?? '0.1.0',
    producerTaxId: process.env.SOFTWARE_PRODUCER_TAX_ID ?? '999999990',
    /** N.º de certificado atribuído pela AT ("0" enquanto não certificado) */
    certificateNumber: process.env.AT_CERTIFICATE_NUMBER ?? '0',
  },
  /**
   * Modo fiscal estrito: exige código de validação AT (ATCUD) nas séries.
   * Em desenvolvimento pode ser desligado (ATCUD fica "0-N").
   */
  fiscalStrict: bool(process.env.FISCAL_STRICT, false),
};
