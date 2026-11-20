import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PrismaModule } from '../prisma/prisma.module.js';
import { accessTokenTtlSeconds, jwtSecret } from './access-token.js';
import { SessionsService } from './sessions.service.js';

// Sessions, refresh tokens and access-token signing. A module of its own so
// both AuthModule (login, guards) and UsersModule (deactivation, password
// reset) can use it without depending on each other.
@Module({
  imports: [
    PrismaModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: jwtSecret(config),
        // Pin the algorithm both ways, so a token claiming a different one is rejected.
        signOptions: {
          algorithm: 'HS256',
          expiresIn: accessTokenTtlSeconds(config),
        },
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
  ],
  providers: [SessionsService],
  exports: [SessionsService, JwtModule],
})
export class SessionsModule {}
