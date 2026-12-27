import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import fs from 'node:fs';
import path from 'node:path';
import compression from 'compression';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { config } from './config';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.useBodyParser('json', { limit: '30mb' }); // faturas de fornecedores em PDF (até 18 MB, em base64)
  // respostas comprimidas (JSON, JavaScript, CSS): carrega muito mais depressa, sobretudo no iPad em rede móvel
  app.use(compression({ threshold: 1024 }));
  app.setGlobalPrefix('api');
  app.enableCors({ origin: config.corsOrigin.split(','), credentials: true });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }));
  app.enableShutdownHooks();
  // Em produção a API também serve a interface web (mesmo endereço, sem CORS).
  const webDir = path.resolve(process.env.WEB_DIST ?? path.join(__dirname, '../../web/dist'));
  if (fs.existsSync(path.join(webDir, 'index.html'))) {
    // ficheiros com impressão digital no nome (assets/*-HASH.js) nunca mudam: o navegador guarda-os 1 ano;
    // o index.html e os ícones voltam a ser verificados, para as atualizações aparecerem logo
    app.useStaticAssets(path.join(webDir, 'assets'), { prefix: '/assets', index: false, maxAge: '365d', immutable: true });
    app.useStaticAssets(webDir, { index: false, maxAge: '1h' });
    app.use((req: { method: string; path: string }, res: { sendFile: (f: string, o?: { headers: Record<string, string> }) => void }, next: () => void) =>
      req.method === 'GET' && !req.path.startsWith('/api') && !req.path.startsWith('/assets/')
        ? res.sendFile(path.join(webDir, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } })
        : next(),
    );
    Logger.log(`Interface web servida a partir de ${webDir}`, 'Bootstrap');
  }
  await app.listen(config.port, '0.0.0.0');
  Logger.log(`API em http://localhost:${config.port}/api (modo fiscal ${config.fiscalStrict ? 'ESTRITO' : 'desenvolvimento'})`, 'Bootstrap');
}
bootstrap();
