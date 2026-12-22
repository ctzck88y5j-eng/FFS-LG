import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { createPublicKey } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../config';
import { generateKeyPair, signMessage } from './fiscal/signature';

/**
 * Gere a chave privada de assinatura. Em produção a chave deve ser a mesma cuja chave
 * pública foi entregue à AT no processo de certificação — nunca a gere de novo.
 */
@Injectable()
export class SigningService implements OnModuleInit {
  private readonly logger = new Logger(SigningService.name);
  private privateKey = '';
  publicKey = '';
  /** Chave gerada automaticamente (desenvolvimento): não serve para produção nem certificação */
  devKey = false;
  source = '';

  onModuleInit() {
    // Alternativa ao ficheiro: a chave em PEM numa variável de ambiente (alojamento sem disco persistente).
    const fromEnv = process.env.SIGNING_KEY?.replace(/\\n/g, '\n').trim();
    if (fromEnv) {
      this.privateKey = fromEnv;
      this.publicKey = createPublicKey(this.privateKey).export({ type: 'spki', format: 'pem' }).toString();
      this.source = 'SIGNING_KEY';
      return;
    }
    const file = path.resolve(config.signingKeyPath);
    if (!fs.existsSync(file)) {
      if (config.fiscalStrict) throw new Error(`Chave de assinatura não encontrada em ${file}`);
      this.logger.warn(`Chave de assinatura não encontrada: a gerar chave de DESENVOLVIMENTO em ${file}`);
      this.devKey = true;
      const kp = generateKeyPair();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, kp.privateKey, { mode: 0o600 });
      fs.writeFileSync(file.replace(/\.pem$/, '') + '.pub.pem', kp.publicKey);
      fs.writeFileSync(path.join(path.dirname(file), '.dev-key'), 'Chave gerada automaticamente: não usar em produção\n');
    }
    this.privateKey = fs.readFileSync(file, 'utf8');
    if (fs.existsSync(path.join(path.dirname(file), '.dev-key'))) this.devKey = true;
    this.source = this.source || file;
    this.publicKey = createPublicKey(this.privateKey).export({ type: 'spki', format: 'pem' }).toString();
  }

  sign(message: string) {
    return signMessage(message, this.privateKey);
  }

  get keyVersion() {
    return config.signingKeyVersion;
  }
}
