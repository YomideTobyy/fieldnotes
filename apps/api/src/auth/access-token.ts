import type { ConfigService } from '@nestjs/config';
import type { Role } from '@fieldnotes/shared';

/** What we put inside the JWT. Keep it small: anyone holding the token can read it. */
export interface AccessTokenPayload {
  /** "subject": the user id. */
  sub: string;
  role: Role;
}

export function jwtSecret(config: ConfigService): string {
  const secret = config.getOrThrow<string>('JWT_SECRET');
  if (secret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters (see .env.example)');
  }
  return secret;
}

export function accessTokenTtlSeconds(config: ConfigService): number {
  const seconds = Number(config.get<string>('JWT_EXPIRES_IN_SECONDS') ?? 3600);
  if (!Number.isInteger(seconds) || seconds <= 0) {
    throw new Error('JWT_EXPIRES_IN_SECONDS must be a positive whole number');
  }
  return seconds;
}
