import { Body, Controller, Get, HttpCode, HttpStatus, Ip, Param, Post } from '@nestjs/common';
import {
  forgotPasswordSchema,
  resetTokenCheckSchema,
  type ForgotPasswordInput,
  type RecoveryOptions,
  resetWithTokenSchema,
  type PasswordResetAuditEntry,
  type PublicUser,
  type ResetLinkResponse,
  type ResetTokenStatus,
  type ResetWithTokenInput,
} from '@fieldnotes/shared';
import type { Membership } from '../auth/authenticated-request.js';
import { CurrentMembership, CurrentUser, PlatformOwner, ProjectRoles, Public } from '../auth/decorators.js';
import { uuidParam } from '../common/params.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { PasswordResetService } from './password-reset.service.js';

// Password recovery without email (Phase 9). The routes live under the paths
// they belong to (a project's members, accounts, your own account, auth), so
// each gets the right lock from the guards.
@Controller()
export class PasswordResetController {
  constructor(private readonly resets: PasswordResetService) {}

  /** A research lead makes a one-time link for a field worker of this project. */
  @Post('projects/:projectId/members/:userId/reset-link')
  @ProjectRoles('OWNER')
  leadLink(
    @CurrentMembership() membership: Membership,
    @Param('userId', uuidParam) userId: string,
  ): Promise<ResetLinkResponse> {
    return this.resets.createLeadLink(membership, userId.toLowerCase());
  }

  /**
   * Phase 9g: the platform owner has the normal reset email sent to the
   * account's own address. Nothing about the link comes back.
   */
  @Post('users/:id/send-reset-email')
  @PlatformOwner()
  @HttpCode(HttpStatus.ACCEPTED)
  sendResetEmail(@CurrentUser() actor: PublicUser, @Param('id', uuidParam) id: string): Promise<{ message: string }> {
    return this.resets.sendResetEmailFor(actor.id, id.toLowerCase());
  }

  /** The reset record of an account (platform owner), without project names. */
  @Get('users/:id/password-resets')
  @PlatformOwner()
  accountRecord(@Param('id', uuidParam) id: string): Promise<PasswordResetAuditEntry[]> {
    return this.resets.auditFor(id.toLowerCase(), 'platform-owner');
  }

  /** Your own reset record: who reset your password, and when. */
  @Get('me/password-resets')
  myRecord(@CurrentUser() user: PublicUser): Promise<PasswordResetAuditEntry[]> {
    return this.resets.auditFor(user.id);
  }

  /** What "Forgot password?" can offer here: email, or "ask your research lead". */
  @Public()
  @Get('auth/recovery-options')
  recoveryOptions(): RecoveryOptions {
    return this.resets.recoveryOptions();
  }

  /** "Forgot password?" by email. Always the same answer (202), whether or not the account exists. */
  @Public()
  @Post('auth/forgot-password')
  @HttpCode(HttpStatus.ACCEPTED)
  forgotPassword(
    @Ip() ip: string | undefined,
    @Body(new ZodValidationPipe(forgotPasswordSchema)) body: ForgotPasswordInput,
  ): { message: string } {
    return this.resets.forgotPassword(body.email, ip ?? 'unknown');
  }

  /** The platform owner sends a test email to themselves (checks the SMTP settings). */
  @Post('users/test-email')
  @PlatformOwner()
  @HttpCode(HttpStatus.ACCEPTED)
  testEmail(@CurrentUser() actor: PublicUser): Promise<{ sentTo: string }> {
    return this.resets.sendTestEmail(actor);
  }

  /** Is this link still good? (No sign-in: the link is the credential.) */
  @Public()
  @Post('auth/reset-password/check')
  @HttpCode(HttpStatus.OK)
  check(
    @Ip() ip: string | undefined,
    @Body(new ZodValidationPipe(resetTokenCheckSchema)) body: { token: string },
  ): Promise<ResetTokenStatus> {
    return this.resets.check(body.token, ip ?? 'unknown');
  }

  /** Chooses a new password with a link. Every sign-in of the account ends. */
  @Public()
  @Post('auth/reset-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  async reset(
    @Ip() ip: string | undefined,
    @Body(new ZodValidationPipe(resetWithTokenSchema)) body: ResetWithTokenInput,
  ): Promise<void> {
    await this.resets.useToken(body.token, body.password, ip ?? 'unknown');
  }
}
