import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ParticipantsModule } from '../participants/participants.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { UsersModule } from '../users/users.module.js';
import { RemovalController, SyncRemovedController } from './removal.controller.js';
import { RemovalService } from './removal.service.js';

@Module({
  imports: [PrismaModule, AuthModule, UsersModule, ParticipantsModule],
  controllers: [RemovalController, SyncRemovedController],
  providers: [RemovalService],
})
export class RemovalModule {}
