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

// ---------------------------------------------------------------------------
// Join codes: people create their own ENUMERATOR account in the mobile app
// with a code an admin shares with the field team.
// ---------------------------------------------------------------------------

/** Letters and digits that can't be mistaken for each other (no 0/O, 1/I/L). */
export const JOIN_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const JOIN_CODE_LENGTH = 8;

/** " k7mp-q2xr " -> "K7MPQ2XR": how codes are stored and compared. */
export function normalizeJoinCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]+/g, '');
}

/** "K7MPQ2XR" -> "K7MP-Q2XR": easier to read out and type. */
export function formatJoinCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, '$1-');
}

/** What the person types; the server compares it normalized. */
export const joinCodeInputSchema = z
  .string()
  .max(64)
  .transform(normalizeJoinCode)
  .pipe(z.string().min(1, 'Required'));

/** POST /auth/join: creates an ENUMERATOR account with the server's join code. */
export const joinSchema = z.object({
  email: emailSchema,
  password: newPasswordSchema,
  name: nameSchema,
  joinCode: joinCodeInputSchema,
});
export type JoinInput = z.infer<typeof joinSchema>;

/** GET/POST /join-code (admin only). code null: sign-up from the app is off. */
export const joinCodeStatusSchema = z.object({
  code: z.string().nullable(),
  createdAt: z.iso.datetime().nullable(),
});
export type JoinCodeStatus = z.infer<typeof joinCodeStatusSchema>;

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

/** PATCH /users/:id (admin only). Send the fields to change. */
export const updateUserSchema = z
  .strictObject({
    name: nameSchema.optional(),
    role: roleSchema.optional(),
  })
  .refine((body) => body.name !== undefined || body.role !== undefined, {
    message: 'Send name and/or role',
  });
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

/** POST /users/:id/reset-password (admin only): the user's new password. */
export const resetPasswordSchema = z.strictObject({
  password: newPasswordSchema,
});
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

/** POST /auth/refresh and POST /auth/logout. */
export const refreshTokenRequestSchema = z.strictObject({
  refreshToken: z.string().min(1, 'Required').max(200),
});
export type RefreshTokenRequest = z.infer<typeof refreshTokenRequestSchema>;

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

/** A user as the API returns it. There is deliberately no passwordHash field. */
export const publicUserSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  name: z.string(),
  role: roleSchema,
  /** false after an admin deactivates the account: it cannot log in. */
  isActive: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type PublicUser = z.infer<typeof publicUserSchema>;

/** Returned by POST /auth/register, /auth/login and /auth/refresh. */
export const authResponseSchema = z.object({
  /** Short-lived (15 min by default). Send as "Authorization: Bearer <accessToken>". */
  accessToken: z.string(),
  tokenType: z.literal('Bearer'),
  /** Seconds until accessToken expires. */
  expiresIn: z.number().int().positive(),
  /**
   * Long-lived (30 days by default). Store it securely; exchange it at
   * POST /auth/refresh for a new pair. Each one works ONCE: always keep the
   * newest one, because sending an old one again ends the session.
   */
  refreshToken: z.string(),
  /** Seconds until refreshToken expires (if it is not used before then). */
  refreshExpiresIn: z.number().int().positive(),
  user: publicUserSchema,
});
export type AuthResponse = z.infer<typeof authResponseSchema>;
