import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Env } from './config/env.js';
import { limitSlowRequests } from './slow-requests.js';

/** Largest JSON request body accepted. Bigger requests get 413 Payload Too Large. */
export const JSON_BODY_LIMIT = '1mb';

/**
 * App-wide HTTP settings, applied in main.ts and in the e2e tests so both run
 * the API the same way.
 */
export function configureApp(app: NestExpressApplication) {
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  // First of all, before anything reads a request.
  app.use(limitSlowRequests());

  // Express's default limit is 100 kB, which a form with long choice lists
  // (e.g. every district in a country) can exceed. The form schema has its own
  // caps (MAX_QUESTIONS, MAX_CHOICES); this keeps the transport limit deliberate.
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });

  // Behind a reverse proxy, this makes req.ip the real client address
  // (rate limits are per IP). Off by default: the socket address is used.
  app.set('trust proxy', config.get('TRUST_PROXY', { infer: true }));

  // Browsers may only call the API from the listed origins (e.g. the web
  // dashboard). With none listed, no cross-origin browser access is allowed.
  // The mobile app is not a browser and is not affected.
  const origins = config.get('CORS_ORIGINS', { infer: true });
  if (origins.length > 0) {
    app.enableCors({
      origin: origins,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      allowedHeaders: ['Authorization', 'Content-Type'],
      exposedHeaders: ['Content-Disposition', 'Retry-After'],
      maxAge: 600,
    });
  }
}
