import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { PublicUser, Role } from '@fieldnotes/shared';
import type { AuthenticatedRequest } from './authenticated-request.js';

export const IS_PUBLIC_KEY = 'isPublic';
export const ROLES_KEY = 'roles';

/** Opt a route (or a whole controller) out of the global JwtAuthGuard. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/**
 * Only users with one of these roles may call the route. Checked by RolesGuard.
 * At least one role is required: an empty @Roles() on a method would otherwise
 * override a class-level @Roles('ADMIN') and open the route to everyone.
 */
export const Roles = (...roles: [Role, ...Role[]]) =>
  SetMetadata(ROLES_KEY, roles);

/** Injects the user that JwtAuthGuard loaded for this request. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): PublicUser | undefined =>
    ctx.switchToHttp().getRequest<AuthenticatedRequest>().user,
);
