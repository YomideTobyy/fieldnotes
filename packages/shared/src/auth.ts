import { z } from 'zod';

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

export const ROLES = ['ADMIN', 'ENUMERATOR'] as const;
export const roleSchema = z.enum(ROLES);
export type Role = z.infer<typeof roleSchema>;

/** Trim + lower-case. The database rejects emails that are not stored this way. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

// Normalizes first, then checks the format, so " Alice@Example.com " is accepted
// and comes out as "alice@example.com".
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ error: 'Must be a valid email address' }));

// Upper bound keeps hashing cost predictable (argon2 work grows with input size).
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Must be at most ${PASSWORD_MAX_LENGTH} characters`);

// \p{Cc} = control characters (NUL, tab, newline, ...). Postgres cannot even store NUL.
export const nameSchema = z
  .string()
  .trim()
  .min(1, 'Required')
  .max(100)
  .regex(/^\P{Cc}*$/u, 'Must not contain control characters');

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/** POST /auth/register: creates the first ADMIN. Only works while there are no users. */
export const registerSchema = z.object({
  email: emailSchema,
  password: newPasswordSchema,
  name: nameSchema,
});
export type RegisterInput = z.infer<typeof registerSchema>;

/**
 * POST /auth/login. The password only gets a max length, not the new-password rules:
 * a wrong login must always produce the same generic 401, never a hint about the rules.
 */
export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Required').max(PASSWORD_MAX_LENGTH),
});
export type LoginInput = z.infer<typeof loginSchema>;

/** POST /users (admin only). */
export const createUserSchema = z.object({
  email: emailSchema,
  password: newPasswordSchema,
  name: nameSchema,
  role: roleSchema,
});
export type CreateUserInput = z.infer<typeof createUserSchema>;

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

/** A user as the API returns it. There is deliberately no passwordHash field. */
export const publicUserSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  name: z.string(),
  role: roleSchema,
  createdAt: z.iso.datetime(),
});
export type PublicUser = z.infer<typeof publicUserSchema>;

/** Returned by POST /auth/register and POST /auth/login. */
export const authResponseSchema = z.object({
  accessToken: z.string(),
  tokenType: z.literal('Bearer'),
  /** Seconds until accessToken expires. */
  expiresIn: z.number().int().positive(),
  user: publicUserSchema,
});
export type AuthResponse = z.infer<typeof authResponseSchema>;
