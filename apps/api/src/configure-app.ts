import type { NestExpressApplication } from '@nestjs/platform-express';

/** Largest JSON request body accepted. Bigger requests get 413 Payload Too Large. */
export const JSON_BODY_LIMIT = '1mb';

/**
 * App-wide HTTP settings, applied in main.ts and in the e2e tests so both run
 * the API the same way.
 */
export function configureApp(app: NestExpressApplication) {
  // Express's default limit is 100 kB, which a form with long choice lists
  // (e.g. every district in a country) can exceed. The form schema has its own
  // caps (MAX_QUESTIONS, MAX_CHOICES); this keeps the transport limit deliberate.
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
}
