import { Body, Controller, Post } from '@nestjs/common';
import {
  createUserSchema,
  type CreateUserInput,
  type PublicUser,
} from '@fieldnotes/shared';
import { Roles } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { UsersService } from './users.service.js';

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  /** Admin only: creates an ENUMERATOR or ADMIN user. */
  @Post()
  @Roles('ADMIN')
  create(
    @Body(new ZodValidationPipe(createUserSchema)) body: CreateUserInput,
  ): Promise<PublicUser> {
    return this.users.create(body);
  }
}
