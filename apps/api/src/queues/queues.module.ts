import { Global, Module } from '@nestjs/common';
import { JobQueues } from './job-queues.js';

/** One shared connection to the job queues, for every module that adds jobs. */
@Global()
@Module({
  providers: [JobQueues],
  exports: [JobQueues],
})
export class QueuesModule {}
