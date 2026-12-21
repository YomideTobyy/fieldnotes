import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import { AdminModule } from './admin/admin.module.js';
import { AiModule } from './ai/ai.module.js';
import { AnalysesModule } from './analyses/analyses.module.js';
import { AuthModule } from './auth/auth.module.js';
import { EmailChangeModule } from './email-change/email-change.module.js';
import { ExportsModule } from './exports/exports.module.js';
import { MalformedJsonFilter } from './common/malformed-json.filter.js';
import { TooManyRequestsFilter } from './common/too-many-requests.filter.js';
import { validateEnv } from './config/env.js';
import { FormsModule } from './forms/forms.module.js';
import { HealthModule } from './health/health.module.js';
import { ParticipantsModule } from './participants/participants.module.js';
import { ProjectsModule } from './projects/projects.module.js';
import { MeModule } from './me/me.module.js';
import { PasswordResetModule } from './password-reset/password-reset.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { QueuesModule } from './queues/queues.module.js';
import { RemovalModule } from './removal/removal.module.js';
import { SubmissionsModule } from './submissions/submissions.module.js';
import { SyncModule } from './sync/sync.module.js';
import { UsersModule } from './users/users.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      // Make ConfigService injectable everywhere without re-importing ConfigModule.
      isGlobal: true,
      // The .env lives at the repo root. This file runs from apps/api/src or
      // apps/api/dist, both three levels below the root.
      envFilePath: join(import.meta.dirname, '../../../.env'),
      // Check every variable at startup and stop with a clear message if one is wrong.
      validate: validateEnv,
    }),
    PrismaModule,
    QueuesModule,
    HealthModule,
    AuthModule,
    UsersModule,
    ProjectsModule,
    ParticipantsModule,
    MeModule,
    PasswordResetModule,
    EmailChangeModule,
    AdminModule,
    AiModule,
    FormsModule,
    SyncModule,
    SubmissionsModule,
    ExportsModule,
    AnalysesModule,
    RemovalModule,
  ],
  // Registered here (not in main.ts) so Nest can inject their dependencies.
  providers: [
    { provide: APP_FILTER, useClass: MalformedJsonFilter },
    { provide: APP_FILTER, useClass: TooManyRequestsFilter },
  ],
})
export class AppModule {}
