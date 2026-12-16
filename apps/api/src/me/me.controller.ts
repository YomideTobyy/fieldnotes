import { Body, Controller, Get, HttpCode, HttpStatus, Patch, Post } from '@nestjs/common';
import {
  changePasswordSchema,
  updateMeSchema,
  updatePreferencesSchema,
  type ChangePasswordInput,
  type MeResponse,
  type Preferences,
  type PublicUser,
  type SignedOutElsewhere,
  type UpdateMeInput,
  type UpdatePreferencesInput,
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
  async get(@CurrentUser() user: PublicUser): Promise<MeResponse> {
    return this.meResponse(user);
  }

  /** Changes your own name (Phase 9). */
  @Patch()
  async rename(
    @CurrentUser() user: PublicUser,
    @Body(new ZodValidationPipe(updateMeSchema)) body: UpdateMeInput,
  ): Promise<MeResponse> {
    return this.meResponse(await this.me.rename(user, body.name));
  }

  private async meResponse(user: PublicUser): Promise<MeResponse> {
    return {
      ...user,
      canCreateProjects: this.projects.canCreateProjects(user),
      preferences: await this.me.preferences(user.id),
    };
  }

  /** Your display preferences (Phase 10): time zone, date format, theme, text size, language. */
  @Get('preferences')
  preferences(@CurrentUser() user: PublicUser): Promise<Preferences> {
    return this.me.preferences(user.id);
  }

  @Patch('preferences')
  updatePreferences(
    @CurrentUser() user: PublicUser,
    @Body(new ZodValidationPipe(updatePreferencesSchema)) body: UpdatePreferencesInput,
  ): Promise<Preferences> {
    return this.me.updatePreferences(user.id, body);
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
