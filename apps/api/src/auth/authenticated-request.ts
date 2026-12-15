import type { ProjectRole, PublicUser } from '@fieldnotes/shared';

/** The caller's membership of the project in the URL, checked by AccessGuard. */
export interface Membership {
  projectId: string;
  userId: string;
  role: ProjectRole;
}

/** The parts of an HTTP request the auth guards read and write. */
export interface AuthenticatedRequest {
  headers: { authorization?: string };
  params?: Record<string, string | undefined>;
  /** Set by JwtAuthGuard once the token is verified and the user is loaded. */
  user?: PublicUser;
  /** Set by JwtAuthGuard: the session (sign-in) the access token belongs to. */
  sessionId?: string;
  /** Set by AccessGuard on routes marked @ProjectRoles(...). */
  membership?: Membership;
}
