import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Ip, Post } from '@nestjs/common';
import {
  confirmEmailChangeSchema,
  requestEmailChangeSchema,
  resetTokenCheckSchema,
  type ConfirmEmailChangeInput,
  type EmailChanged,
  type EmailChangeStatus,
  type EmailChangeRecordEntry,
  type EmailChangeTokenStatus,
  type EmailChangeUndone,
  type PublicUser,
  type RequestEmailChangeInput,
  type UndoEmailTokenStatus,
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

  /** Your own record: when your address was changed, locked or changed back. */
  @Get('me/email-change/history')
  history(@CurrentUser() user: PublicUser): Promise<EmailChangeRecordEntry[]> {
    return this.changes.history(user.id);
  }

  /** "Lock this change now": the previous address can't undo it any more. 409 until 24 hours after that address was sent its link. */
  @Post('me/email-change/lock')
  @HttpCode(HttpStatus.OK)
  lock(@CurrentUser() user: PublicUser): Promise<EmailChangeStatus> {
    return this.changes.lockMine(user.id);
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

  /** The same lock, from the page that just confirmed the change (it may not be signed in). */
  @Public()
  @Post('auth/confirm-email/lock')
  @HttpCode(HttpStatus.NO_CONTENT)
  async lockWithToken(
    @Ip() ip: string | undefined,
    @Body(new ZodValidationPipe(resetTokenCheckSchema)) body: { token: string },
  ): Promise<void> {
    await this.changes.lockWithToken(body.token, ip ?? 'unknown');
  }

  /** Is this undo link (sent to the previous address) still good? */
  @Public()
  @Post('auth/undo-email-change/check')
  @HttpCode(HttpStatus.OK)
  checkUndo(
    @Ip() ip: string | undefined,
    @Body(new ZodValidationPipe(resetTokenCheckSchema)) body: { token: string },
  ): Promise<UndoEmailTokenStatus> {
    return this.changes.checkUndo(body.token, ip ?? 'unknown');
  }

  /** Undoes the change. The link is enough: the password may have been changed by whoever took the account. */
  @Public()
  @Post('auth/undo-email-change')
  @HttpCode(HttpStatus.OK)
  undo(
    @Ip() ip: string | undefined,
    @Body(new ZodValidationPipe(resetTokenCheckSchema)) body: { token: string },
  ): Promise<EmailChangeUndone> {
    return this.changes.undo(body.token, ip ?? 'unknown');
  }
}
