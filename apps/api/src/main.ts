import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  const config = app.get(ConfigService);
  // Values from .env are always strings, so convert explicitly.
  const port = Number(config.get<string>('API_PORT') ?? 3000);

  await app.listen(port);
  console.log(`API listening on http://localhost:${port}`);
}
await bootstrap();
