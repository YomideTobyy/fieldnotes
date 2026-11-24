import { Controller, Delete, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import type { JoinCodeStatus, PublicUser } from '@fieldnotes/shared';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { JoinCodesService } from './join-codes.service.js';

// The join code for sign-up in the mobile app: admin only.
@Controller('join-code')
@Roles('ADMIN')
export class JoinCodesController {
  constructor(private readonly joinCodes: JoinCodesService) {}

  /** The current code, or code: null when sign-up is off. */
  @Get()
  status(): Promise<JoinCodeStatus> {
    return this.joinCodes.status();
  }

  /** Turns sign-up on with a new code, or replaces the current one. */
  @Post()
  @HttpCode(HttpStatus.OK)
  replace(@CurrentUser() admin: PublicUser): Promise<JoinCodeStatus> {
    return this.joinCodes.replace(admin.id);
  }

  /** Turns sign-up off. */
  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  async turnOff(): Promise<void> {
    await this.joinCodes.turnOff();
  }
}
