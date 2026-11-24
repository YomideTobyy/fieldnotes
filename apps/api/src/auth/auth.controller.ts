import { Body, Controller, HttpCode, HttpStatus, Ip, Post } from '@nestjs/common';
import {
  joinSchema,
  loginSchema,
  refreshTokenRequestSchema,
  registerSchema,
  type AuthResponse,
  type JoinInput,
  type LoginInput,
  type RefreshTokenRequest,
  type RegisterInput,
} from '@fieldnotes/shared';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AuthService } from './auth.service.js';
import { Public } from './decorators.js';
import { SessionsService } from './sessions.service.js';

// No access token is needed here: these routes are how you get one (or, for
// refresh/logout, the refresh token in the body is the credential).
@Public()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionsService,
  ) {}

  @Post('register')
  register(
    @Body(new ZodValidationPipe(registerSchema)) body: RegisterInput,
  ): Promise<AuthResponse> {
    return this.auth.register(body);
  }

  /**
   * Creates an ENUMERATOR account with the server's join code (shared by an
   * admin), and signs it in. Used by the mobile app's "Create an account".
   */
  @Post('join')
  join(
    @Ip() ip: string | undefined,
    @Body(new ZodValidationPipe(joinSchema)) body: JoinInput,
  ): Promise<AuthResponse> {
    return this.auth.join(body, ip ?? 'unknown');
  }

  // POST defaults to 201 Created; logging in creates nothing, so answer 200.
  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(
    @Ip() ip: string | undefined,
    @Body(new ZodValidationPipe(loginSchema)) body: LoginInput,
  ): Promise<AuthResponse> {
    return this.auth.login(body, ip ?? 'unknown');
  }

  /** Exchanges a refresh token for a new access token AND a new refresh token. */
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  refresh(
    @Ip() ip: string | undefined,
    @Body(new ZodValidationPipe(refreshTokenRequestSchema)) body: RefreshTokenRequest,
  ): Promise<AuthResponse> {
    return this.auth.refresh(body.refreshToken, ip ?? 'unknown');
  }

  /** Ends the session. Always 204, so it reveals nothing about the token. */
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Body(new ZodValidationPipe(refreshTokenRequestSchema)) body: RefreshTokenRequest,
  ): Promise<void> {
    await this.sessions.logout(body.refreshToken);
  }
}
