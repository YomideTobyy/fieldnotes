import {
  Body,
  Controller,
  ForbiddenException,
  Headers,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  createUserSchema,
  type CreateUserInput,
  type PublicUser,
} from '@fieldnotes/shared';
import type { AccessTokenPayload } from '../auth/access-token.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { UsersService } from './users.service.js';

const validateCreateUser = new ZodValidationPipe(createUserSchema);

@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly jwt: JwtService,
  ) {}

  /** Admin only: creates an ENUMERATOR or ADMIN user. */
  @Post()
  async create(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: unknown,
  ): Promise<PublicUser> {
    // Check who is calling before looking at the body, so anonymous callers get
    // 401 rather than validation details. (Step 5's guard does this ordering for us.)
    await this.requireAdmin(authorization);
    const input: CreateUserInput = validateCreateUser.transform(body);
    return this.users.create(input);
  }

  // TEMPORARY: step 5 replaces this with a reusable guard.
  // Checks "Authorization: Bearer <token>", verifies the token, requires role ADMIN.
  private async requireAdmin(authorization: string | undefined) {
    const [scheme, token] = authorization?.split(' ') ?? [];
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      throw new UnauthorizedException();
    }
    let payload: AccessTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessTokenPayload>(token);
    } catch {
      throw new UnauthorizedException();
    }
    if (payload.role !== 'ADMIN') {
      throw new ForbiddenException();
    }
  }
}
