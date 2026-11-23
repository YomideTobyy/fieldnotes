import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ExportsController } from './exports.controller.js';
import { ExportsQueue } from './exports-queue.js';
import { ExportsService } from './exports.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [ExportsController],
  providers: [ExportsService, ExportsQueue],
})
export class ExportsModule {}
