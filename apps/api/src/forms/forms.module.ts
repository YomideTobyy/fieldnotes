import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { FormsController } from './forms.controller.js';
import { FormsService } from './forms.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [FormsController],
  providers: [FormsService],
})
export class FormsModule {}
