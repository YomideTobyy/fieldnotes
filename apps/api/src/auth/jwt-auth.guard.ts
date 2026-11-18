import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { z } from 'zod';
import { UsersService } from '../users/users.service.js';
import type { AccessTokenPayload } from './access-token.js';
import type { AuthenticatedRequest } from './authenticated-request.js';
import { IS_PUBLIC_KEY } from './decorators.js';

const userId = z.uuid();

/**
 * Registered globally: every route needs "Authorization: Bearer <token>" unless
 * it is marked @Public(). A route someone forgets to annotate is locked, not open.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly users: UsersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const [scheme, token] = request.headers.authorization?.split(' ') ?? [];
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      throw new UnauthorizedException();
    }

    let payload: AccessTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessTokenPayload>(token);
    } catch {
      // Bad signature, expired, wrong algorithm, not a JWT at all: all the same to the caller.
      throw new UnauthorizedException();
    }

    // Load the user fresh from the database instead of trusting the token alone:
    // a deleted user is locked out immediately, and RolesGuard sees the current role.
    const user = userId.safeParse(payload.sub).success
      ? await this.users.findById(payload.sub)
      : null;
    if (!user) {
      throw new UnauthorizedException();
    }

    request.user = user;
    return true;
  }
}
