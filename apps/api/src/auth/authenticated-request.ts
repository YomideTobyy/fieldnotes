import type { PublicUser } from '@fieldnotes/shared';

/** The parts of an HTTP request the auth guards read and write. */
export interface AuthenticatedRequest {
  headers: { authorization?: string };
  /** Set by JwtAuthGuard once the token is verified and the user is loaded. */
  user?: PublicUser;
}
