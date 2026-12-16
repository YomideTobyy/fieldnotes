import 'reflect-metadata';
import { emailStatusLine } from '@fieldnotes/shared';
import { networkInterfaces } from 'node:os';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './configure-app.js';

const UPLOAD_TIME_LIMIT_MS = 60 * 60_000;

/** This computer's IPv4 addresses on its networks (e.g. the Wi-Fi), for the startup message. */
function networkAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
    .map((a) => a!.address);
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureApp(app);
  // On Ctrl+C / shutdown, run onModuleDestroy hooks (e.g. close DB connections).
  app.enableShutdownHooks();
  // Node ends any request that takes longer than 5 minutes to arrive. An hour's
  // recording (about 30 MB) needs longer on a weak phone signal. Every other
  // request keeps the 5 minutes (see slow-requests.ts).
  app.getHttpServer().requestTimeout = UPLOAD_TIME_LIMIT_MS;

  const config = app.get(ConfigService);
  // Values from .env are always strings, so convert explicitly.
  const port = Number(config.get<string>('API_PORT') ?? 3000);
  // Every network interface, so phones on the Wi-Fi can reach the API. "::"
  // is "all addresses" for IPv6 and IPv4 together (it includes 0.0.0.0).
  // API_HOST=127.0.0.1 would keep the API to this computer only.
  const host = config.get<string>('API_HOST') || '::';

  await app.listen(port, host);
  console.log(`API listening on http://localhost:${port}`);
  console.log(emailStatusLine(process.env));
  if (host === '::' || host === '0.0.0.0') {
    for (const address of networkAddresses()) {
      console.log(`  from phones on the same network: http://${address}:${port}`);
    }
  }
}
await bootstrap();
