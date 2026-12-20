import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { config } from '../config';

/**
 * Cifra de segredos guardados na base de dados (senhas e certificados da AT): AES-256-GCM.
 * A chave vem de SECRETS_KEY (recomendado em produção) ou, na falta, de JWT_SECRET.
 */
const key = () =>
  createHash('sha256')
    .update(process.env.SECRETS_KEY || config.jwtSecret)
    .digest();

export function seal(plain: string): string {
  if (!plain) return '';
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
}

export function unseal(sealed: string): string {
  if (!sealed) return '';
  const [v, iv, tag, data] = sealed.split(':');
  if (v !== 'v1') throw new Error('Formato de segredo desconhecido');
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}
