import { Body, Controller, Get, Patch, Put } from '@nestjs/common';
import {
  updatePlatformAiSchema,
  updateProjectAiSchema,
  type PlatformAi,
  type ProjectAi,
  type PublicUser,
  type UpdatePlatformAiInput,
  type UpdateProjectAiInput,
} from '@fieldnotes/shared';
import type { Membership } from '../auth/authenticated-request.js';
import { CurrentMembership, CurrentUser, PlatformOwner, ProjectRoles } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AiService } from './ai.service.js';

// The AI switches (Phase 10). Two people decide, each about their own part:
// the platform owner for the server, a research lead for their project.
@Controller()
export class AiController {
  constructor(private readonly ai: AiService) {}

  /** The server's AI status: on or off, which service and model, whether a key is set (never the key). */
  @Get('admin/ai')
  @PlatformOwner()
  platform(): Promise<PlatformAi> {
    return this.ai.platform();
  }

  /** The platform switch and/or the daily limit per project. */
  @Patch('admin/ai')
  @PlatformOwner()
  updatePlatform(
    @CurrentUser() actor: PublicUser,
    @Body(new ZodValidationPipe(updatePlatformAiSchema)) body: UpdatePlatformAiInput,
  ): Promise<PlatformAi> {
    return this.ai.updatePlatform(actor.id, body);
  }

  /** The project's AI switch and its record: visible to every member, so nobody's answers are sent in secret. */
  @Get('projects/:projectId/ai')
  @ProjectRoles('OWNER', 'COLLECTOR')
  project(@CurrentMembership() membership: Membership): Promise<ProjectAi> {
    return this.ai.project(membership.projectId);
  }

  /** Turns AI themes on (with the confirmation) or off for the project. Research leads only. */
  @Put('projects/:projectId/ai')
  @ProjectRoles('OWNER')
  updateProject(
    @CurrentMembership() membership: Membership,
    @Body(new ZodValidationPipe(updateProjectAiSchema)) body: UpdateProjectAiInput,
  ): Promise<ProjectAi> {
    return this.ai.updateProject(membership, body);
  }
}
