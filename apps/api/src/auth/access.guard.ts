import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ProjectRole } from '@fieldnotes/shared';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthenticatedRequest } from './authenticated-request.js';
import { PLATFORM_OWNER_KEY, PROJECT_ROLES_KEY } from './decorators.js';

const projectIdSchema = z.uuid();

/**
 * Registered globally, after JwtAuthGuard. Enforces:
 *  - @PlatformOwner(): the caller runs this server;
 *  - @ProjectRoles(...): the caller is a member of the project in the URL
 *    (:projectId) with one of the roles. The membership is read fresh from
 *    the database on every request, so a removal or demotion takes effect
 *    at once.
 *
 * This is the first of two locks. The second: every service query is limited
 * to that project id, so an id from another project is "not found" even on a
 * route of a project the caller does belong to.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const platformOwner = this.reflector.getAllAndOverride<boolean | undefined>(PLATFORM_OWNER_KEY, targets);
    const roles = this.reflector.getAllAndOverride<ProjectRole[] | undefined>(PROJECT_ROLES_KEY, targets);
    if (!platformOwner && roles === undefined) {
      return true; // any signed-in user (or a @Public route)
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const { user } = request;
    if (!user) {
      // A check on a @Public route: nobody is signed in, so nobody qualifies.
      throw new UnauthorizedException();
    }

    if (platformOwner && !user.isPlatformOwner) {
      throw new ForbiddenException('Only the platform owner can do this.');
    }

    if (roles !== undefined) {
      // Only possible by bypassing the decorator's types: deny.
      if (roles.length === 0) {
        throw new ForbiddenException();
      }
      const parsed = projectIdSchema.safeParse(request.params?.projectId);
      if (!parsed.success) {
        throw new NotFoundException('Project not found.');
      }
      const projectId = parsed.data.toLowerCase();
      const member = await this.prisma.projectMember.findUnique({
        where: { projectId_userId: { projectId, userId: user.id } },
        select: { role: true },
      });
      // Not a member, or no such project: the same answer, so ids can't be probed.
      if (!member) {
        throw new NotFoundException('Project not found.');
      }
      if (!roles.includes(member.role)) {
        throw new ForbiddenException(
          member.role === 'COLLECTOR' ? 'Only research leads of this project can do this.' : undefined,
        );
      }
      request.membership = { projectId, userId: user.id, role: member.role };
    }
    return true;
  }
}
