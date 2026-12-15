// Checks that only apply on a real server (APP_ENV=production, which
// docker-compose.prod.yml sets for every app). Locally and in tests the apps
// start with the friendly defaults; in production they refuse to start while a
// setting is missing or still a placeholder copied from .env.production.example.
//
// Messages name the setting and the problem, never its value.

import { emailConfig } from './email.js';

export interface ProductionProblem {
  path: string;
  message: string;
}

/** Whether these settings are for production (APP_ENV=production). */
export function isProduction(env: Record<string, unknown>): boolean {
  return String(env.APP_ENV ?? '').trim().toLowerCase() === 'production';
}

/** Text that is obviously still a placeholder from an example file. */
const PLACEHOLDER = /change[-_ ]?me|replace[-_ ]?(me|this|with)|placeholder|your[-_ .]|@example\.(com|org|net)\b|^x{3,}$|<[^>]*>|\.\.\./i;

export function looksLikePlaceholder(value: string): boolean {
  return PLACEHOLDER.test(value);
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** The password inside a connection URL ("" when there is none or the URL is malformed). */
function urlPassword(value: string): string {
  try {
    return decodeURIComponent(new URL(value).password);
  } catch {
    return '';
  }
}

function checkConnection(problems: ProductionProblem[], env: Record<string, unknown>, name: string, what: string) {
  const value = text(env[name]);
  if (!value) return; // "required" is reported by the app's own schema
  const password = urlPassword(value);
  if (!password) problems.push({ path: name, message: `Must include a password for ${what} in production` });
  else if (looksLikePlaceholder(password)) problems.push({ path: name, message: `The ${what} password is still a placeholder` });
  else if (password.length < 16) problems.push({ path: name, message: `The ${what} password must be at least 16 characters in production` });
}

function checkAiKeys(problems: ProductionProblem[], env: Record<string, unknown>) {
  for (const name of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY']) {
    const value = text(env[name]);
    // Empty is allowed: AI themes are then unavailable, nothing else is affected.
    if (value && looksLikePlaceholder(value)) problems.push({ path: name, message: 'Still a placeholder: set the real key, or leave it empty' });
  }
}

/** What is wrong with the API's settings for production (empty when nothing). */
/**
 * Email for password recovery (Phase 9): off is fine, half set is not. When
 * it is on, links must be https:// and the password must be real.
 */
function checkEmail(problems: ProductionProblem[], env: Record<string, unknown>) {
  const config = emailConfig(env);
  if (config.status === 'invalid') {
    problems.push(...config.problems);
    return;
  }
  if (config.status === 'off') return;
  if (!config.settings.publicWebUrl.startsWith('https://')) {
    problems.push({ path: 'PUBLIC_WEB_URL', message: 'Must be https:// in production (reset links carry a secret)' });
  }
  // The sender may be written 'Name <address>': only the address is checked.
  const sender = config.settings.from.match(/<([^<>]+)>/)?.[1] ?? config.settings.from;
  const values = { SMTP_PASSWORD: config.settings.password, SMTP_USER: config.settings.user, SMTP_HOST: config.settings.host, SMTP_FROM: sender };
  for (const [name, value] of Object.entries(values)) {
    if (looksLikePlaceholder(value)) problems.push({ path: name, message: 'Still a placeholder: set the real value, or remove all SMTP_ settings' });
  }
}

/** One line for the startup log: is password recovery by email on? */
export function emailStatusLine(env: Record<string, unknown>): string {
  const config = emailConfig(env);
  return config.status === 'on'
    ? `Password recovery by email: on (SMTP ${config.settings.host}:${config.settings.port}, links to ${config.settings.publicWebUrl})`
    : 'Password recovery by email: OFF (no SMTP_ settings). Research leads and the platform owner can still make reset links.';
}

export function apiProductionProblems(env: Record<string, unknown>): ProductionProblem[] {
  const problems: ProductionProblem[] = [];
  const secret = text(env.JWT_SECRET);
  if (secret && looksLikePlaceholder(secret)) problems.push({ path: 'JWT_SECRET', message: 'Still a placeholder: generate one (see .env.production.example)' });
  checkConnection(problems, env, 'DATABASE_URL', 'the database');
  checkConnection(problems, env, 'REDIS_URL', 'Redis');
  const owner = text(env.PLATFORM_OWNER_EMAIL);
  if (!owner) problems.push({ path: 'PLATFORM_OWNER_EMAIL', message: 'Required in production: your own email, so a stranger who signs up first gets nothing special' });
  else if (looksLikePlaceholder(owner)) problems.push({ path: 'PLATFORM_OWNER_EMAIL', message: 'Still a placeholder: set your own email' });
  const proxy = text(env.TRUST_PROXY).toLowerCase();
  if (!proxy || proxy === 'false') {
    problems.push({ path: 'TRUST_PROXY', message: 'Required behind Nginx (e.g. loopback,uniquelocal), or every request seems to come from the proxy' });
  }
  for (const origin of text(env.CORS_ORIGINS).split(',').map((o) => o.trim()).filter(Boolean)) {
    if (!origin.startsWith('https://')) problems.push({ path: 'CORS_ORIGINS', message: 'Only https:// origins in production' });
  }
  checkEmail(problems, env);
  return problems;
}

/** What is wrong with the worker's settings for production. */
export function workerProductionProblems(env: Record<string, unknown>): ProductionProblem[] {
  const problems: ProductionProblem[] = [];
  checkConnection(problems, env, 'DATABASE_URL', 'the database');
  checkConnection(problems, env, 'REDIS_URL', 'Redis');
  checkAiKeys(problems, env);
  checkEmail(problems, env);
  return problems;
}

/** What is wrong with the web dashboard's settings for production. */
export function webProductionProblems(env: Record<string, unknown>): ProductionProblem[] {
  const problems: ProductionProblem[] = [];
  if (!text(env.API_URL)) problems.push({ path: 'API_URL', message: 'Required in production: where the web server reaches the API (e.g. http://api:3000)' });
  checkConnection(problems, env, 'REDIS_URL', 'Redis');
  const publicApi = text(env.PUBLIC_API_URL);
  if (publicApi && !publicApi.startsWith('https://')) {
    problems.push({ path: 'PUBLIC_API_URL', message: 'Must be https:// in production (phones would send passwords unencrypted)' });
  }
  const publicWeb = text(env.PUBLIC_WEB_URL);
  if (!publicWeb) {
    problems.push({ path: 'PUBLIC_WEB_URL', message: "Required in production: the dashboard's https:// address, for password reset links" });
  } else if (!publicWeb.startsWith('https://')) {
    problems.push({ path: 'PUBLIC_WEB_URL', message: 'Must be https:// in production (reset links carry a secret)' });
  }
  if (text(env.COOKIE_SECURE).toLowerCase() === 'false') {
    problems.push({ path: 'COOKIE_SECURE', message: 'Must not be false in production: the session cookie would also travel over plain HTTP' });
  }
  return problems;
}
