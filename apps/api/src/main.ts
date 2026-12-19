import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import fs from 'node:fs';
import path from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { config } from './config';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.useBodyParser('json', { limit: '30mb' }); // faturas de fornecedores em PDF (até 18 MB, em base64)
  app.setGlobalPrefix('api');
  app.enableCors({ origin: config.corsOrigin.split(','), credentials: true });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }));
  app.enableShutdownHooks();
  // Em produção a API também serve a interface web (mesmo endereço, sem CORS).
  const webDir = path.resolve(process.env.WEB_DIST ?? path.join(__dirname, '../../web/dist'));
  if (fs.existsSync(path.join(webDir, 'index.html'))) {
    app.useStaticAssets(webDir, { index: false, maxAge: '1h' });
    app.use((req: { method: string; path: string }, res: { sendFile: (f: string) => void }, next: () => void) =>
      req.method === 'GET' && !req.path.startsWith('/api') ? res.sendFile(path.join(webDir, 'index.html')) : next(),
    );
    Logger.log(`Interface web servida a partir de ${webDir}`, 'Bootstrap');
  }
  await app.listen(config.port, '0.0.0.0');
  Logger.log(`API em http://localhost:${config.port}/api (modo fiscal ${config.fiscalStrict ? 'ESTRITO' : 'desenvolvimento'})`, 'Bootstrap');
}
bootstrap();
