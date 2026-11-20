import type { ConfigService } from '@nestjs/config';
import type { Role } from '@fieldnotes/shared';

/** What we put inside the JWT. Keep it small: anyone holding the token can read it. */
export interface AccessTokenPayload {
  /** "subject": the user id. */
  sub: string;
  role: Role;
  /** The session this token belongs to: revoking the session ends the token too. */
  sid: string;
}

export function jwtSecret(config: ConfigService): string {
  const secret = config.getOrThrow<string>('JWT_SECRET');
  if (secret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters (see .env.example)');
  }
  return secret;
}

/** Access tokens are short-lived: 15 minutes unless ACCESS_TOKEN_TTL_SECONDS says otherwise. */
export function accessTokenTtlSeconds(config: ConfigService): number {
  return positiveInteger(config, 'ACCESS_TOKEN_TTL_SECONDS', 15 * 60);
}

/** Refresh tokens last 30 days unless REFRESH_TOKEN_TTL_DAYS says otherwise. */
export function refreshTokenTtlSeconds(config: ConfigService): number {
  return positiveInteger(config, 'REFRESH_TOKEN_TTL_DAYS', 30) * 24 * 60 * 60;
}

function positiveInteger(config: ConfigService, name: string, fallback: number): number {
  const value = Number(config.get<string>(name) ?? fallback);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive whole number`);
  }
  return value;
}
