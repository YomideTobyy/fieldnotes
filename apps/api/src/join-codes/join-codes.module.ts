import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { JoinCodesController } from './join-codes.controller.js';
import { JoinCodesService } from './join-codes.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [JoinCodesController],
  providers: [JoinCodesService],
  exports: [JoinCodesService],
})
export class JoinCodesModule {}
