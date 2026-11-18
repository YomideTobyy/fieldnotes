import { Controller, Get } from '@nestjs/common';
import type { PublicUser } from '@fieldnotes/shared';
import { CurrentUser } from '../auth/decorators.js';

@Controller('me')
export class MeController {
  /** The logged-in user, as loaded by JwtAuthGuard (no passwordHash). */
  @Get()
  me(@CurrentUser() user: PublicUser): PublicUser {
    return user;
  }
}
