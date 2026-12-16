import { ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import {
  AI_PROVIDERS,
  aiBlockMessage,
  aiConfig,
  aiConsentStatement,
  aiSwitchBlock,
  type AiBlock,
  type AiConfig,
  type AiProvider,
  type PlatformAi,
  type ProjectAi,
  type UpdatePlatformAiInput,
  type UpdateProjectAiInput,
} from '@fieldnotes/shared';
import { loadAiSwitches, type Prisma } from '@fieldnotes/db';
import type { Membership } from '../auth/authenticated-request.js';
import { RateLimiter } from '../auth/rate-limiter.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DAY_MS = 24 * 60 * 60_000;
/** The whole record is always shown, so it must not be possible to flood it. Turning off is never limited. */
const TURN_ONS_PER_PROJECT = 10;

/**
 * The AI switches (Phase 10): the platform owner's, each project's, and the
 * daily limit. Both switches start OFF. The worker checks them again just
 * before it sends anything (apps/worker/src/jobs/theme-analysis.ts).
 */
@Injectable()
export class AiService {
  /**
   * The AI service this server is set up for, and whether it has a key (never
   * the key itself). Public so tests can switch it.
   */
  config: AiConfig = aiConfig(process.env);

  constructor(
    private readonly prisma: PrismaService,
    private readonly limiter: RateLimiter,
  ) {}

  // --- the platform owner's panel -------------------------------------------

  async platform(): Promise<PlatformAi> {
    const row = await this.prisma.platformSettings.findUniqueOrThrow({ where: { id: 1 } });
    return {
      enabled: row.aiEnabled,
      provider: this.config.provider,
      providerName: this.config.providerName,
      model: this.config.model,
      keyConfigured: this.config.keyConfigured,
      keyVariable: this.config.keyVariable,
      dailyLimit: row.aiDailyLimit,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /** The platform switch and the daily limit. Turning off always works; turning on needs a key. */
  async updatePlatform(actorId: string, input: UpdatePlatformAiInput): Promise<PlatformAi> {
    if (input.enabled && !this.config.keyConfigured) {
      throw new ConflictException(
        `AI themes can't be turned on: no AI key is set on this server. Add ${this.config.keyVariable} to the server's settings file and restart it first.`,
      );
    }
    await this.prisma.platformSettings.update({
      where: { id: 1 },
      data: { aiEnabled: input.enabled, aiDailyLimit: input.dailyLimit, updatedById: actorId },
    });
    return this.platform();
  }

  // --- a project's switch ------------------------------------------------------

  /** The project's switch, whether an analysis can start now, and the record. For every member. */
  async project(projectId: string): Promise<ProjectAi> {
    const { provider, providerName, model } = this.config;
    const switches = await loadAiSwitches(this.prisma, projectId);
    const usedToday = await this.usedToday(this.prisma, projectId);
    const record = await this.prisma.projectAiRecord.findMany({
      where: { projectId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, enabled: true, provider: true, statement: true, createdAt: true, userId: true, userName: true },
    });
    return {
      block: aiSwitchBlock(switches, this.config) ?? (usedToday >= switches.dailyLimit ? 'daily_limit' : null),
      serverReady: this.config.keyConfigured && switches.platformEnabled,
      enabled: switches.projectProvider !== null,
      provider,
      providerName,
      model,
      dailyLimit: switches.dailyLimit,
      usedToday,
      record: record.map((r) => ({
        id: r.id,
        enabled: r.enabled,
        providerName: AI_PROVIDERS[r.provider as AiProvider]?.name ?? r.provider,
        statement: r.statement,
        by: { id: r.userId, name: r.userName },
        at: r.createdAt.toISOString(),
      })),
    };
  }

  /**
   * Turns AI themes on or off for the project, and records who did it, when,
   * for which AI service and the words they confirmed.
   */
  async updateProject(membership: Membership, input: UpdateProjectAiInput): Promise<ProjectAi> {
    const { projectId, userId } = membership;
    await this.prisma.$transaction(async (tx) => {
      // The same lock as member changes and starting an analysis: they take turns.
      await lockProject(tx, projectId);
      const actor = await tx.projectMember.findUnique({
        where: { projectId_userId: { projectId, userId } },
        select: { role: true, user: { select: { name: true } } },
      });
      if (actor?.role !== 'OWNER') throw new ForbiddenException('You are no longer a research lead of this project.');

      const before = await loadAiSwitches(tx, projectId);
      if (!input.enabled) {
        if (before.projectProvider === null) return; // already off: nothing to record
        await tx.project.update({ where: { id: projectId }, data: { aiProvider: null } });
        await tx.projectAiRecord.create({ data: { projectId, userId, userName: actor.user.name, enabled: false, provider: before.projectProvider } });
        return;
      }

      if (input.provider !== this.config.provider) {
        throw new ConflictException(`This server now uses ${this.config.providerName} for AI themes. Reload the page and read the confirmation again.`);
      }
      const block = aiSwitchBlock({ ...before, projectProvider: this.config.provider }, this.config);
      if (block) throw new ConflictException(this.message(block, before.dailyLimit));
      if (before.projectProvider === this.config.provider) return; // already on for this service
      this.limiter.consume(`ai-turn-on:${projectId}`, TURN_ONS_PER_PROJECT, DAY_MS, 'AI themes were turned on too often today. Try again tomorrow.');
      await tx.project.update({ where: { id: projectId }, data: { aiProvider: this.config.provider } });
      await tx.projectAiRecord.create({
        data: {
          projectId,
          userId,
          userName: actor.user.name,
          enabled: true,
          provider: this.config.provider,
          statement: aiConsentStatement(this.config.providerName),
        },
      });
    });
    return this.project(projectId);
  }

  // --- enforcement -----------------------------------------------------------------

  /**
   * Refuses to go on (403) unless both switches allow this project's answers to
   * be sent. Call it inside the transaction that starts an analysis.
   */
  async assertSwitchedOn(tx: Prisma.TransactionClient, projectId: string): Promise<void> {
    const switches = await loadAiSwitches(tx, projectId);
    const block = aiSwitchBlock(switches, this.config);
    if (block) throw new ForbiddenException(this.message(block, switches.dailyLimit));
  }

  /** Refuses (429) an analysis beyond the project's daily limit. Needs the project's row locked, so parallel requests count. */
  async assertWithinDailyLimit(tx: Prisma.TransactionClient, projectId: string): Promise<void> {
    const { dailyLimit } = await loadAiSwitches(tx, projectId);
    if ((await this.usedToday(tx, projectId)) >= dailyLimit) {
      const message = this.message('daily_limit', dailyLimit);
      throw new HttpException({ statusCode: 429, error: 'Too Many Requests', message }, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  /**
   * Analyses the project started in the last 24 hours. One that failed before
   * the worker began (nothing was sent, nothing was paid) doesn't count.
   */
  private usedToday(db: Prisma.TransactionClient, projectId: string): Promise<number> {
    return db.analysis.count({
      where: {
        projectId,
        createdAt: { gt: new Date(Date.now() - DAY_MS) },
        NOT: { status: 'FAILED', startedAt: null },
      },
    });
  }

  private message(block: AiBlock, dailyLimit: number): string {
    return aiBlockMessage(block, { providerName: this.config.providerName, dailyLimit });
  }
}

/** Takes the project's row until the transaction ends. */
export async function lockProject(tx: Prisma.TransactionClient, projectId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "Project" WHERE "id" = ${projectId}::uuid FOR UPDATE`;
}
