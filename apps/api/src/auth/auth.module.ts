import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JoinCodesModule } from '../join-codes/join-codes.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { RateLimiter } from './rate-limiter.service.js';
import { RolesGuard } from './roles.guard.js';
import { SessionsModule } from './sessions.module.js';

@Module({
  imports: [PrismaModule, UsersModule, SessionsModule, JoinCodesModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    RateLimiter,
    // Global guards run on every route, in this order: first "who are you?"
    // (JwtAuthGuard, 401), then "are you allowed?" (RolesGuard, 403).
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AuthModule {}
