import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { databaseTarget, PrismaClient, prismaClientOptions } from '@fieldnotes/db';

const logger = new Logger('PrismaService');

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  // host:port/database, never the password. Logged so you can see which DB the app uses.
  private readonly databaseTarget: string;

  constructor(config: ConfigService) {
    const url = config.getOrThrow<string>('DATABASE_URL');
    super(prismaClientOptions(url));
    this.databaseTarget = databaseTarget(url);
  }

  async onModuleInit() {
    await this.$connect();
    // The pg driver only opens a connection on the first query, so run one now:
    // a wrong host, port, password or database name stops the app at startup.
    await this.$queryRaw`SELECT 1`;
    logger.log(`Connected to Postgres at ${this.databaseTarget}`);
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
