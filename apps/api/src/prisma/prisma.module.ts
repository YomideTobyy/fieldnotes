import { Module } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';

@Module({
  providers: [PrismaService],
  // Exported so any module that imports PrismaModule can inject PrismaService.
  exports: [PrismaService],
})
export class PrismaModule {}
