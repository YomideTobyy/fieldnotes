import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HealthModule } from './health/health.module.js';
import { PrismaModule } from './prisma/prisma.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      // Make ConfigService injectable everywhere without re-importing ConfigModule.
      isGlobal: true,
      // The .env lives at the repo root. This file runs from apps/api/src or
      // apps/api/dist, both three levels below the root.
      envFilePath: join(import.meta.dirname, '../../../.env'),
    }),
    PrismaModule,
    HealthModule,
  ],
})
export class AppModule {}
