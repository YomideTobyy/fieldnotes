import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module.js';
import { MeController } from './me.controller.js';

@Module({
  imports: [ProjectsModule],
  controllers: [MeController],
})
export class MeModule {}
