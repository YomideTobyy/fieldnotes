import { Controller, Get } from '@nestjs/common';
import type { MeResponse, PublicUser } from '@fieldnotes/shared';
import { CurrentUser } from '../auth/decorators.js';
import { ProjectsService } from '../projects/projects.service.js';

@Controller('me')
export class MeController {
  constructor(private readonly projects: ProjectsService) {}

  /** The signed-in account (as JwtAuthGuard loaded it; no passwordHash), and whether it may start projects. */
  @Get()
  me(@CurrentUser() user: PublicUser): MeResponse {
    return { ...user, canCreateProjects: this.projects.canCreateProjects(user) };
  }
}
