import { Module } from '@nestjs/common';
import { SessionsModule } from '../auth/sessions.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PasswordService } from './password.service.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

@Module({
  imports: [PrismaModule, SessionsModule],
  controllers: [UsersController],
  providers: [UsersService, PasswordService],
  exports: [UsersService, PasswordService],
})
export class UsersModule {}
