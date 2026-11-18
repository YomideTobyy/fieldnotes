import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@fieldnotes/shared';
import type { AuthenticatedRequest } from './authenticated-request.js';
import { ROLES_KEY } from './decorators.js';

/** Registered globally, after JwtAuthGuard. Enforces @Roles(...) where present. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Role[] | undefined>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    // No @Roles at all: any logged-in user may call the route.
    if (required === undefined) {
      return true;
    }
    // @Roles with an empty list (only possible by bypassing the decorator's types): deny.
    if (required.length === 0) {
      throw new ForbiddenException();
    }

    const { user } = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!user) {
      // @Roles on a @Public route: nobody is logged in, so nobody qualifies.
      throw new UnauthorizedException();
    }
    if (!required.includes(user.role)) {
      // 403: we know who you are, but you are not allowed to do this.
      throw new ForbiddenException();
    }
    return true;
  }
}
