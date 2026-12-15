import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { updateUserSchema, type PublicUser, type UpdateUserInput } from '@fieldnotes/shared';
import { CurrentUser, PlatformOwner } from '../auth/decorators.js';
import { uuidParam } from '../common/params.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { UsersService } from './users.service.js';

// Account management: the platform owner only. (Who belongs to which
// project is managed per project, by its research leads.)
//
// Phase 9g: the platform owner can never obtain, see, set or use anyone
// else's password or reset link. So there is no "create an account with a
// password" here (people sign up themselves) and no "set a new password":
// the only help is POST /users/:id/send-reset-email (password-reset module),
// which emails the normal reset link to the account's own address.
@Controller('users')
@PlatformOwner()
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(): Promise<PublicUser[]> {
    return this.users.list();
  }

  /** Renames an account. */
  @Patch(':id')
  update(
    @CurrentUser() actor: PublicUser,
    @Param('id', uuidParam) id: string,
    @Body(new ZodValidationPipe(updateUserSchema)) body: UpdateUserInput,
  ): Promise<PublicUser> {
    return this.users.update(actor.id, id.toLowerCase(), body);
  }

  /** The user can no longer log in; all their sessions end immediately. */
  @Post(':id/deactivate')
  @HttpCode(HttpStatus.OK)
  deactivate(
    @CurrentUser() actor: PublicUser,
    @Param('id', uuidParam) id: string,
  ): Promise<PublicUser> {
    return this.users.setActive(actor.id, id.toLowerCase(), false);
  }

  @Post(':id/reactivate')
  @HttpCode(HttpStatus.OK)
  reactivate(
    @CurrentUser() actor: PublicUser,
    @Param('id', uuidParam) id: string,
  ): Promise<PublicUser> {
    return this.users.setActive(actor.id, id.toLowerCase(), true);
  }
}
