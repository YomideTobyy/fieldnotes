import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Ip, Param, Patch, Post } from '@nestjs/common';
import {
  createProjectSchema,
  joinProjectSchema,
  updateMemberSchema,
  updateProjectSchema,
  type CreateProjectInput,
  type JoinProjectInput,
  type ProjectDetail,
  type ProjectMember,
  type ProjectSummary,
  type PublicUser,
  type UpdateMemberInput,
  type UpdateProjectInput,
} from '@fieldnotes/shared';
import type { Membership } from '../auth/authenticated-request.js';
import { CurrentMembership, CurrentUser, ProjectRoles } from '../auth/decorators.js';
import { uuidParam } from '../common/params.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { ProjectsService } from './projects.service.js';

@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  /** Starts a project; the caller becomes its research lead. 403 when LEAD_SIGNUP is closed. */
  @Post()
  create(
    @CurrentUser() user: PublicUser,
    @Body(new ZodValidationPipe(createProjectSchema)) body: CreateProjectInput,
  ): Promise<ProjectDetail> {
    return this.projects.create(user, body);
  }

  /** The caller's projects, with their role in each. */
  @Get()
  list(@CurrentUser() user: PublicUser): Promise<ProjectSummary[]> {
    return this.projects.listMine(user.id);
  }

  /** Joins a project with its code, as a field worker. 404 for a code that matches nothing. */
  @Post('join')
  @HttpCode(HttpStatus.OK)
  join(
    @CurrentUser() user: PublicUser,
    @Ip() ip: string | undefined,
    @Body(new ZodValidationPipe(joinProjectSchema)) body: JoinProjectInput,
  ): Promise<ProjectSummary> {
    return this.projects.join(user, body.code, ip ?? 'unknown');
  }

  @Get(':projectId')
  @ProjectRoles('OWNER', 'COLLECTOR')
  get(@CurrentMembership() membership: Membership): Promise<ProjectDetail> {
    return this.projects.get(membership);
  }

  @Patch(':projectId')
  @ProjectRoles('OWNER')
  update(
    @CurrentMembership() membership: Membership,
    @Body(new ZodValidationPipe(updateProjectSchema)) body: UpdateProjectInput,
  ): Promise<ProjectDetail> {
    return this.projects.update(membership, body);
  }

  /** Turns joining by code on with a new code, or replaces the code. */
  @Post(':projectId/join-code')
  @HttpCode(HttpStatus.OK)
  @ProjectRoles('OWNER')
  replaceJoinCode(@CurrentMembership() membership: Membership): Promise<ProjectDetail> {
    return this.projects.replaceJoinCode(membership);
  }

  @Delete(':projectId/join-code')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ProjectRoles('OWNER')
  async turnOffJoinCode(@CurrentMembership() membership: Membership): Promise<void> {
    await this.projects.turnOffJoinCode(membership);
  }

  @Get(':projectId/members')
  @ProjectRoles('OWNER')
  members(@CurrentMembership() membership: Membership): Promise<ProjectMember[]> {
    return this.projects.members(membership);
  }

  /**
   * Promotes to or demotes from research lead (the last one can't be demoted),
   * and/or sets their participant prefix ("TO" gives TO-001, TO-002...).
   */
  @Patch(':projectId/members/:userId')
  @ProjectRoles('OWNER')
  setRole(
    @CurrentMembership() membership: Membership,
    @Param('userId', uuidParam) userId: string,
    @Body(new ZodValidationPipe(updateMemberSchema)) body: UpdateMemberInput,
  ): Promise<ProjectMember[]> {
    return this.projects.updateMember(membership, userId.toLowerCase(), body);
  }

  /** Leaves the project (Phase 9). The last research lead can't leave. */
  @Post(':projectId/leave')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ProjectRoles('OWNER', 'COLLECTOR')
  async leave(@CurrentMembership() membership: Membership): Promise<void> {
    await this.projects.leave(membership);
  }

  /**
   * Removes someone from the project. The last research lead can't be
   * removed. Says whether the join code was replaced (so they can't rejoin).
   */
  @Delete(':projectId/members/:userId')
  @HttpCode(HttpStatus.OK)
  @ProjectRoles('OWNER')
  removeMember(
    @CurrentMembership() membership: Membership,
    @Param('userId', uuidParam) userId: string,
  ): Promise<{ joinCodeReplaced: boolean }> {
    return this.projects.removeMember(membership, userId.toLowerCase());
  }
}
