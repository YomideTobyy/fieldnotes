import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import {
  createUserSchema,
  resetPasswordSchema,
  updateUserSchema,
  type CreateUserInput,
  type PublicUser,
  type ResetPasswordInput,
  type UpdateUserInput,
} from '@fieldnotes/shared';
import { CurrentUser, PlatformOwner } from '../auth/decorators.js';
import { uuidParam } from '../common/params.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { UsersService } from './users.service.js';

// Account management: the platform owner only. (Who belongs to which
// project is managed per project, by its research leads.)
@Controller('users')
@PlatformOwner()
export class UsersController {
  constructor(private readonly users: UsersService) {}

  /** Creates an account for someone (it joins projects with a code). */
  @Post()
  create(
    @Body(new ZodValidationPipe(createUserSchema)) body: CreateUserInput,
  ): Promise<PublicUser> {
    return this.users.create(body);
  }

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

  /** Sets a new password (tell the user in person); all their sessions end. */
  @Post(':id/reset-password')
  @HttpCode(HttpStatus.OK)
  resetPassword(
    @CurrentUser() actor: PublicUser,
    @Param('id', uuidParam) id: string,
    @Body(new ZodValidationPipe(resetPasswordSchema)) body: ResetPasswordInput,
  ): Promise<PublicUser> {
    return this.users.resetPassword(actor.id, id.toLowerCase(), body.password);
  }
}
