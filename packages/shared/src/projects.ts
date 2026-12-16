import { z } from 'zod';
import { DEFAULT_PREFERENCES, preferencesSchema } from './preferences.js';

// Research projects (Phase 5). Everything belongs to one project, and only
// its members can see it. A user's role is per project:
//
//   OWNER     "Research lead": manages forms, members and the join code,
//             sees every submission, exports, analyses; can also collect.
//   COLLECTOR "Field worker": downloads forms, sends interviews, sees only
//             their own submissions.

export const PROJECT_ROLES = ['OWNER', 'COLLECTOR'] as const;
export const projectRoleSchema = z.enum(PROJECT_ROLES);
export type ProjectRole = z.infer<typeof projectRoleSchema>;

/** The words people see for each role. */
export const PROJECT_ROLE_LABELS: Record<ProjectRole, string> = {
  OWNER: 'Research lead',
  COLLECTOR: 'Field worker',
};

const projectNameSchema = z
  .string()
  .trim()
  .min(1, 'Required')
  .max(120)
  .regex(/^\P{Cc}*$/u, 'Must not contain control characters');

const projectDescriptionSchema = z
  .string()
  .trim()
  .max(2000)
  .regex(/^[^\0]*$/, 'Must not contain NUL characters');

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/** POST /projects: the creator becomes its OWNER. */
export const createProjectSchema = z.strictObject({
  name: projectNameSchema,
  description: projectDescriptionSchema.optional(),
});
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

/** PATCH /projects/:projectId (OWNER). Send what changes; description null clears it. */
export const updateProjectSchema = z
  .strictObject({
    name: projectNameSchema.optional(),
    description: projectDescriptionSchema.nullable().optional(),
  })
  .refine((body) => body.name !== undefined || body.description !== undefined, {
    message: 'Send name and/or description',
  });
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

/**
 * A field worker's participant prefix (Phase 6): 1-6 letters or digits, e.g.
 * "TO" gives participant codes TO-001, TO-002... Typed any case; stored upper.
 */
export const participantPrefixSchema = z
  .string()
  .trim()
  .toUpperCase()
  .pipe(z.string().regex(/^[A-Z0-9]{1,6}$/, 'Use 1 to 6 letters or digits, e.g. TO'));

/**
 * PATCH /projects/:projectId/members/:userId (OWNER): promote or demote, and/or
 * set the participant prefix (null clears it).
 */
export const updateMemberSchema = z
  .strictObject({
    role: projectRoleSchema.optional(),
    participantPrefix: participantPrefixSchema.nullable().optional(),
  })
  .refine((body) => body.role !== undefined || body.participantPrefix !== undefined, {
    message: 'Send role and/or participantPrefix',
  });
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

/** A project as one of its members sees it in a list (GET /projects). */
export const projectSummarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  createdAt: z.iso.datetime(),
  /** The caller's role in this project. */
  role: projectRoleSchema,
});
export type ProjectSummary = z.infer<typeof projectSummarySchema>;

/** GET /projects/:projectId. The join code is shown to OWNERs only (null for others). */
export const projectDetailSchema = projectSummarySchema.extend({
  /** null: joining by code is off (or the caller is not an OWNER). */
  joinCode: z.string().nullable(),
  joinCodeCreatedAt: z.iso.datetime().nullable(),
  memberCount: z.number().int().nonnegative(),
});
export type ProjectDetail = z.infer<typeof projectDetailSchema>;

/** GET /projects/:projectId/members (OWNER). */
export const projectMemberSchema = z.object({
  userId: z.uuid(),
  name: z.string(),
  email: z.email(),
  role: projectRoleSchema,
  /** Their participant codes start with this (e.g. "TO"); null until a research lead sets it. */
  participantPrefix: z.string().nullable(),
  /** false: the account was deactivated by the platform owner. */
  isActive: z.boolean(),
  joinedAt: z.iso.datetime(),
});
export type ProjectMember = z.infer<typeof projectMemberSchema>;

/** GET /me: the account, and whether it may create projects (LEAD_SIGNUP or platform owner). */
export const meResponseSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  name: z.string(),
  isPlatformOwner: z.boolean(),
  isActive: z.boolean(),
  createdAt: z.iso.datetime(),
  canCreateProjects: z.boolean(),
  /** How this person likes things shown (Phase 10). An older server doesn't send it: the defaults. */
  preferences: preferencesSchema.catch(DEFAULT_PREFERENCES),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

/**
 * A participant prefix suggested from a project's name (Phase 9): the first
 * letter or digit of each word, up to three ("Livelihoods of migrants" -> LOM),
 * or "RL" (research lead) when the name has none. A number is added if the
 * prefix is already taken in the project (LOM2, LOM3...). Always valid for
 * participantPrefixSchema (1-6 letters or digits).
 */
export function suggestParticipantPrefix(projectName: string, taken: Iterable<string> = []): string {
  const used = new Set([...taken].map((p) => p.toUpperCase()));
  const initials = projectName
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase())
    .join('')
    .slice(0, 3);
  const base = initials || 'RL';
  if (!used.has(base)) return base;
  for (let n = 2; n < 1000; n += 1) {
    const candidate = `${base}${n}`;
    if (!used.has(candidate)) return candidate;
  }
  throw new Error('No free participant prefix');
}
