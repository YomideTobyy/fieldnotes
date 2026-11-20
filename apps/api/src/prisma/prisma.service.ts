import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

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
    // Prisma 7 talks to Postgres through a driver adapter (here: node-postgres).
    super({
      adapter: new PrismaPg({
        connectionString: url,
        // Every session in UTC. The adapter drops time-zone offsets when sending
        // and reading timestamps, so a server set to a local zone would shift
        // every time by hours (and across a daylight-saving change, ambiguously).
        options: '-c TimeZone=UTC',
      }),
    });

    const { hostname, port, pathname } = new URL(url);
    this.databaseTarget = `${hostname}:${port || 5432}${pathname}`;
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
