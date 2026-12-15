import {
  createParamDecorator,
  ExecutionContext,
  InternalServerErrorException,
  SetMetadata,
} from '@nestjs/common';
import type { ProjectRole, PublicUser } from '@fieldnotes/shared';
import type { AuthenticatedRequest, Membership } from './authenticated-request.js';

export const IS_PUBLIC_KEY = 'isPublic';
export const PLATFORM_OWNER_KEY = 'platformOwner';
export const PROJECT_ROLES_KEY = 'projectRoles';

/** Opt a route (or a whole controller) out of the global JwtAuthGuard. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** Only the platform owner (who runs this server) may call the route. Checked by AccessGuard. */
export const PlatformOwner = () => SetMetadata(PLATFORM_OWNER_KEY, true);

/**
 * The route works inside one project: its path has :projectId, and the caller
 * must be a member with one of these roles. Checked by AccessGuard, which
 * answers 404 to non-members (whether the project exists is nobody else's
 * business) and 403 to members with another role.
 *
 * At least one role is required: an empty list would otherwise be easy to
 * mistake for "any member".
 */
export const ProjectRoles = (...roles: [ProjectRole, ...ProjectRole[]]) =>
  SetMetadata(PROJECT_ROLES_KEY, roles);

/** Injects the user that JwtAuthGuard loaded for this request. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): PublicUser | undefined =>
    ctx.switchToHttp().getRequest<AuthenticatedRequest>().user,
);

/** Injects the id of the caller's session (this sign-in), as JwtAuthGuard checked it. */
export const CurrentSessionId = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const sessionId = ctx.switchToHttp().getRequest<AuthenticatedRequest>().sessionId;
  if (!sessionId) throw new InternalServerErrorException('No session on this request');
  return sessionId;
});

/**
 * Injects the caller's membership of the project in the URL, as AccessGuard
 * checked it. Services take the project id from here, never from the request
 * body, so every query is limited to a project the caller belongs to.
 */
export const CurrentMembership = createParamDecorator((_data: unknown, ctx: ExecutionContext): Membership => {
  const membership = ctx.switchToHttp().getRequest<AuthenticatedRequest>().membership;
  if (!membership) {
    // A route using this without @ProjectRoles: a programming error, never "allow".
    throw new InternalServerErrorException('Route has no project check');
  }
  return membership;
});
