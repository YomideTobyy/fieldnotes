import { z } from 'zod';

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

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

/**
 * POST /auth/register: anyone creates an account (Phase 5). An account by
 * itself sees nothing: it joins projects with a code, or creates one. The
 * very first account becomes the platform owner.
 */
export const registerSchema = z.object({
  email: emailSchema,
  password: newPasswordSchema,
  name: nameSchema,
});
export type RegisterInput = z.infer<typeof registerSchema>;

// ---------------------------------------------------------------------------
// Join codes: each project can have one; a research lead shares it with the
// field team, who join the project with it (as field workers).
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

/** POST /projects/join: join the project whose code this is, as a field worker. */
export const joinProjectSchema = z.strictObject({
  code: joinCodeInputSchema,
});
export type JoinProjectInput = z.infer<typeof joinProjectSchema>;

/**
 * POST /auth/login. The password only gets a max length, not the new-password rules:
 * a wrong login must always produce the same generic 401, never a hint about the rules.
 */
export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Required').max(PASSWORD_MAX_LENGTH),
});
export type LoginInput = z.infer<typeof loginSchema>;

/** PATCH /users/:id (platform owner only). */
export const updateUserSchema = z.strictObject({
  name: nameSchema,
});
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

/** PATCH /me (Phase 9): your own name. */
export const updateMeSchema = z.strictObject({
  name: nameSchema,
});
export type UpdateMeInput = z.infer<typeof updateMeSchema>;

/**
 * POST /me/password (Phase 9). The current password proves it is really you
 * (not someone at a computer you left signed in); the new one follows the
 * same rules as signing up.
 */
export const changePasswordSchema = z
  .strictObject({
    currentPassword: z.string().min(1, 'Required').max(PASSWORD_MAX_LENGTH),
    newPassword: newPasswordSchema,
  })
  .refine((input) => input.newPassword !== input.currentPassword, {
    path: ['newPassword'],
    message: 'Choose a password different from your current one.',
  });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** Answer of POST /me/password and POST /me/sign-out-others: how many other sign-ins were ended. */
export interface SignedOutElsewhere {
  signedOut: number;
}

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
  /** Runs this server: manages accounts, may always create projects. No project data by itself. */
  isPlatformOwner: z.boolean(),
  /** false after the platform owner deactivates the account: it cannot log in. */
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

// ---------------------------------------------------------------------------
// Password recovery (Phase 9)
// ---------------------------------------------------------------------------

/** A reset link made by a research lead works for 24 hours. */
export const RESET_LINK_HOURS = 24;
/** A reset link sent by email ("Forgot password?") works for 1 hour. */
export const EMAIL_RESET_LINK_MINUTES = 60;

/** The token part of a reset link: 32 random bytes, base64url (43 characters). */
export const resetTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/, 'This link is not complete. Copy the whole link and try again.');

/** Answer of the routes that make a reset link. The link itself is built by the dashboard. */
export const resetLinkResponseSchema = z.object({
  token: resetTokenSchema,
  expiresAt: z.iso.datetime(),
});
export type ResetLinkResponse = z.infer<typeof resetLinkResponseSchema>;

/** POST /auth/reset-password/check: is this link still good? */
export const resetTokenCheckSchema = z.strictObject({ token: resetTokenSchema });
export const resetTokenStatusSchema = z.discriminatedUnion('valid', [
  z.object({ valid: z.literal(true), email: z.email(), expiresAt: z.iso.datetime() }),
  z.object({ valid: z.literal(false) }),
]);
export type ResetTokenStatus = z.infer<typeof resetTokenStatusSchema>;

/** POST /auth/reset-password: choose a new password with a link. */
export const resetWithTokenSchema = z.strictObject({
  token: resetTokenSchema,
  password: newPasswordSchema,
});
export type ResetWithTokenInput = z.infer<typeof resetWithTokenSchema>;

/**
 * How a password was reset. OWNER_LINK and OWNER_SET are no longer possible
 * (Phase 9g: the platform owner can't make links or set passwords for others);
 * they stay only so older records still read correctly.
 */
export const PASSWORD_RESET_METHOD_LABELS = {
  LEAD_LINK: 'Reset link from a research lead',
  OWNER_LINK: 'Reset link from the platform owner (no longer possible)',
  OWNER_SET: 'New password set by the platform owner (no longer possible)',
  EMAIL: 'Reset link sent by email',
  OWNER_EMAIL: 'Reset link emailed to you at the platform owner\'s request',
  OWNER_SCRIPT: 'Reset on the server (owner recovery script)',
} as const;
export type PasswordResetMethod = keyof typeof PASSWORD_RESET_METHOD_LABELS;

/** One line of the reset record: who, whom, when, how. */
export const passwordResetAuditEntrySchema = z.object({
  id: z.uuid(),
  event: z.enum(['LINK_CREATED', 'PASSWORD_CHANGED']),
  method: z.enum(['LEAD_LINK', 'OWNER_LINK', 'OWNER_SET', 'EMAIL', 'OWNER_EMAIL', 'OWNER_SCRIPT']),
  createdAt: z.iso.datetime(),
  /**
   * Who did it; null when nobody else acted (the person by email, or the
   * server script), and in the platform owner's view of a research lead's
   * link (who leads whom is project information: Phase 9g review).
   */
  actor: z.object({ id: z.uuid(), name: z.string(), email: z.email() }).nullable(),
  /** A research lead did it (also when the platform owner's view leaves out which one). */
  byResearchLead: z.boolean(),
  target: z.object({ id: z.uuid(), name: z.string(), email: z.email() }),
  /** The project through which a research lead acted (never shown to the platform owner). */
  projectName: z.string().nullable(),
});
export type PasswordResetAuditEntry = z.infer<typeof passwordResetAuditEntrySchema>;

/** The dashboard address of a reset link. The token is after "#", so it never reaches a server log. */
export function resetLinkUrl(publicWebUrl: string, token: string): string {
  return `${publicWebUrl.replace(/\/+$/, '')}/reset-password#token=${token}`;
}

/** The token from the part of a reset link after "#" (null if there is none). */
export function tokenFromResetHash(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('token');
  return token && resetTokenSchema.safeParse(token).success ? token : null;
}

// ---------------------------------------------------------------------------
// Changing your email address (Phase 10)
// ---------------------------------------------------------------------------

/** A link that confirms a new email address works for 1 hour, once. */
export const EMAIL_CHANGE_MINUTES = 60;

/** POST /me/email-change: needs the current password; sends the link to the new address. */
export const requestEmailChangeSchema = z.strictObject({
  newEmail: emailSchema,
  currentPassword: z.string().min(1, 'Required').max(PASSWORD_MAX_LENGTH),
});
export type RequestEmailChangeInput = z.infer<typeof requestEmailChangeSchema>;

/** GET /me/email-change. */
export const emailChangeStatusSchema = z.object({
  /** false: this server can't send email, so addresses can't be changed. */
  available: z.boolean(),
  /** A change waiting for its link to be opened. */
  pending: z.object({ newEmail: z.email(), expiresAt: z.iso.datetime() }).nullable(),
  /** Until when the previous address can still undo the last change; null: it can't (any more). */
  undoUntil: z.iso.datetime().nullable().default(null),
  /** From when that change can be locked (emailLockFrom); null with undoUntil set: the email to the previous address has not been sent yet. */
  lockFrom: z.iso.datetime().nullable().default(null),
});
export type EmailChangeStatus = z.infer<typeof emailChangeStatusSchema>;

/** POST /auth/confirm-email/check: is this link still good, and for which address? */
export const emailChangeTokenStatusSchema = z.discriminatedUnion('valid', [
  z.object({ valid: z.literal(true), newEmail: z.email(), expiresAt: z.iso.datetime() }),
  z.object({ valid: z.literal(false) }),
]);
export type EmailChangeTokenStatus = z.infer<typeof emailChangeTokenStatusSchema>;

/**
 * POST /auth/confirm-email. The link alone is not enough: if the new address
 * was mistyped, the link reached a stranger, who could otherwise take over the
 * account. So the account's password is asked again.
 */
export const confirmEmailChangeSchema = z.strictObject({
  token: resetTokenSchema,
  currentPassword: z.string().min(1, 'Required').max(PASSWORD_MAX_LENGTH),
});
export type ConfirmEmailChangeInput = z.infer<typeof confirmEmailChangeSchema>;

export interface EmailChanged {
  email: string;
  /** How many other sign-ins were ended. */
  signedOut: number;
  /** It was the platform owner: PLATFORM_OWNER_EMAIL on the server should follow. */
  platformOwner: boolean;
  /** Until when the previous address can undo the change. */
  undoUntil: string;
  /** The earliest moment the change can be locked: later if the email to the previous address is delayed. */
  lockFrom: string;
  /** For "Lock this change now" on this page (it may not be signed in). Given once, stored as a hash. */
  lockToken: string;
}

/** For this many days after a change, the link sent to the previous address can undo it. */
export const EMAIL_UNDO_DAYS = 3;

/**
 * "Lock this change now" works only from this many hours after the email with
 * the undo link was sent (EmailChange.undoEmailSentAt), and not before it is.
 * A thief who moved an account to their own address could otherwise switch the
 * link off before its owner has read the email, or while email is down.
 */
export const EMAIL_LOCK_AFTER_HOURS = 24;

/** From when a change can be locked whose undo email was sent at this moment. */
export const emailLockFrom = (sentAt: Date): Date => new Date(sentAt.getTime() + EMAIL_LOCK_AFTER_HOURS * 60 * 60_000);

/** POST /auth/undo-email-change/check: is this undo link still good, and which address does it bring back? */
export const undoEmailTokenStatusSchema = z.discriminatedUnion('valid', [
  z.object({ valid: z.literal(true), email: z.email(), expiresAt: z.iso.datetime() }),
  z.object({ valid: z.literal(false) }),
]);
export type UndoEmailTokenStatus = z.infer<typeof undoEmailTokenStatusSchema>;

/** POST /auth/undo-email-change. */
export interface EmailChangeUndone {
  /** The address the account has again. */
  email: string;
  /** false: the reset email could not be queued; "Forgot password?" sends one. */
  resetEmailSent: boolean;
  /** It was the platform owner: PLATFORM_OWNER_EMAIL must name this address. */
  platformOwner: boolean;
}

/** GET /me/email-change/history: one line of what happened to your address. No addresses in it. */
export const emailChangeRecordEntrySchema = z.object({
  id: z.uuid(),
  event: z.enum(['CHANGED', 'LOCKED', 'UNDONE']),
  createdAt: z.iso.datetime(),
});
export type EmailChangeRecordEntry = z.infer<typeof emailChangeRecordEntrySchema>;

/** The dashboard address of an undo link. The token is after "#", so it never reaches a server log. */
export function undoEmailLinkUrl(publicWebUrl: string, token: string): string {
  return `${publicWebUrl.replace(/\/+$/, '')}/undo-email-change#token=${token}`;
}

/** The dashboard address of a confirmation link. The token is after "#", so it never reaches a server log. */
export function emailChangeLinkUrl(publicWebUrl: string, token: string): string {
  return `${publicWebUrl.replace(/\/+$/, '')}/confirm-email#token=${token}`;
}

/** GET /auth/recovery-options: what "Forgot password?" can offer on this server. */
export const recoveryOptionsSchema = z.object({
  /** true: a reset link can be sent by email. false: ask a research lead (or the platform owner). */
  email: z.boolean(),
});
export type RecoveryOptions = z.infer<typeof recoveryOptionsSchema>;

/** POST /auth/forgot-password. */
export const forgotPasswordSchema = z.strictObject({ email: emailSchema });
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

/** The one answer to "Forgot password?", whether or not the account exists (so nobody can find out). */
export const FORGOT_PASSWORD_ANSWER =
  'If an account with this email exists, we have sent it a link to choose a new password. The link works for 1 hour. Check your spam folder too.';

/** What the screens say when email recovery is off. */
export const NO_EMAIL_RECOVERY =
  'Ask your research lead to reset your password: they can make you a one-time link on the Team page. Research leads: ask the platform owner to set up email recovery on the server.';
