import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Ip, Post } from '@nestjs/common';
import {
  confirmEmailChangeSchema,
  requestEmailChangeSchema,
  resetTokenCheckSchema,
  type ConfirmEmailChangeInput,
  type EmailChanged,
  type EmailChangeStatus,
  type EmailChangeTokenStatus,
  type PublicUser,
  type RequestEmailChangeInput,
} from '@fieldnotes/shared';
import { CurrentSessionId, CurrentUser, Public } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { EmailChangeService } from './email-change.service.js';

// Changing your own email address (Phase 10). No route takes a user id.
@Controller()
export class EmailChangeController {
  constructor(private readonly changes: EmailChangeService) {}

  /** Whether addresses can be changed here, and a change that is waiting. */
  @Get('me/email-change')
  status(@CurrentUser() user: PublicUser): Promise<EmailChangeStatus> {
    return this.changes.status(user.id);
  }

  /** Asks for a change: the current password, then a link to the new address and a notice to the old one. */
  @Post('me/email-change')
  @HttpCode(HttpStatus.ACCEPTED)
  request(
    @CurrentUser() user: PublicUser,
    @CurrentSessionId() sessionId: string,
    @Body(new ZodValidationPipe(requestEmailChangeSchema)) body: RequestEmailChangeInput,
  ): Promise<EmailChangeStatus> {
    return this.changes.request(user, sessionId, body);
  }

  @Delete('me/email-change')
  @HttpCode(HttpStatus.NO_CONTENT)
  async cancel(@CurrentUser() user: PublicUser): Promise<void> {
    await this.changes.cancel(user.id);
  }

  /** Is this link still good? (No sign-in: the link may be opened on another device.) */
  @Public()
  @Post('auth/confirm-email/check')
  @HttpCode(HttpStatus.OK)
  check(
    @Ip() ip: string | undefined,
    @Body(new ZodValidationPipe(resetTokenCheckSchema)) body: { token: string },
  ): Promise<EmailChangeTokenStatus> {
    return this.changes.check(body.token, ip ?? 'unknown');
  }

  /** Switches the address: needs the link and the account's password. */
  @Public()
  @Post('auth/confirm-email')
  @HttpCode(HttpStatus.OK)
  confirm(
    @Ip() ip: string | undefined,
    @Body(new ZodValidationPipe(confirmEmailChangeSchema)) body: ConfirmEmailChangeInput,
  ): Promise<EmailChanged> {
    return this.changes.confirm(body, ip ?? 'unknown');
  }
}
