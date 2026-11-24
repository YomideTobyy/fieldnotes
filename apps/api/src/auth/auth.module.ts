import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { PrismaModule } from '../prisma/prisma.module.js';
import { UsersModule } from '../users/users.module.js';
import { AccessGuard } from './access.guard.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { RateLimiter } from './rate-limiter.service.js';
import { SessionsModule } from './sessions.module.js';

@Module({
  imports: [PrismaModule, UsersModule, SessionsModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    RateLimiter,
    // Global guards run on every route, in this order: first "who are you?"
    // (JwtAuthGuard, 401), then "are you allowed here?" (AccessGuard: the
    // platform-owner flag, or membership of the project in the URL).
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
  // One RateLimiter for the whole API (joining a project counts too).
  exports: [RateLimiter],
})
export class AuthModule {}
