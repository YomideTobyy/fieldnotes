import { Body, Controller, Get, HttpCode, HttpStatus, Patch, Post } from '@nestjs/common';
import {
  changePasswordSchema,
  updateMeSchema,
  type ChangePasswordInput,
  type MeResponse,
  type PublicUser,
  type SignedOutElsewhere,
  type UpdateMeInput,
} from '@fieldnotes/shared';
import { CurrentSessionId, CurrentUser } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { ProjectsService } from '../projects/projects.service.js';
import { MeService } from './me.service.js';

// Your own account. Every route acts on the signed-in caller only: there is no
// user id in these URLs, so nobody can point them at someone else.
@Controller('me')
export class MeController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly me: MeService,
  ) {}

  /** The signed-in account (as JwtAuthGuard loaded it; no passwordHash), and whether it may start projects. */
  @Get()
  get(@CurrentUser() user: PublicUser): MeResponse {
    return { ...user, canCreateProjects: this.projects.canCreateProjects(user) };
  }

  /** Changes your own name (Phase 9). */
  @Patch()
  async rename(
    @CurrentUser() user: PublicUser,
    @Body(new ZodValidationPipe(updateMeSchema)) body: UpdateMeInput,
  ): Promise<MeResponse> {
    const updated = await this.me.rename(user, body.name);
    return { ...updated, canCreateProjects: this.projects.canCreateProjects(updated) };
  }

  /** Changes your password (current one required). Your other sign-ins end; this one stays. */
  @Post('password')
  @HttpCode(HttpStatus.OK)
  changePassword(
    @CurrentUser() user: PublicUser,
    @CurrentSessionId() sessionId: string,
    @Body(new ZodValidationPipe(changePasswordSchema)) body: ChangePasswordInput,
  ): Promise<SignedOutElsewhere> {
    return this.me.changePassword(user, sessionId, body);
  }

  /** Ends every sign-in of yours except this one (a lost phone, a shared computer). */
  @Post('sign-out-others')
  @HttpCode(HttpStatus.OK)
  signOutOthers(@CurrentUser() user: PublicUser, @CurrentSessionId() sessionId: string): Promise<SignedOutElsewhere> {
    return this.me.signOutOthers(user, sessionId);
  }
}
