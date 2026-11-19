import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './configure-app.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureApp(app);
  // On Ctrl+C / shutdown, run onModuleDestroy hooks (e.g. close DB connections).
  app.enableShutdownHooks();

  const config = app.get(ConfigService);
  // Values from .env are always strings, so convert explicitly.
  const port = Number(config.get<string>('API_PORT') ?? 3000);

  await app.listen(port);
  console.log(`API listening on http://localhost:${port}`);
}
await bootstrap();
