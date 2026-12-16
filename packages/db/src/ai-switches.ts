import type { AiSwitches } from '@fieldnotes/shared';
import type { Prisma } from './generated/prisma/client.js';

/**
 * The AI switches as they are right now (Phase 10): the platform's and the
 * project's. Read by the API when an analysis is asked for and by the worker
 * just before it sends anything, so both decide from the same thing. Anything
 * missing counts as off.
 */
export async function loadAiSwitches(db: Prisma.TransactionClient, projectId: string): Promise<AiSwitches & { dailyLimit: number }> {
  const settings = await db.platformSettings.findUnique({ where: { id: 1 }, select: { aiEnabled: true, aiDailyLimit: true } });
  const project = await db.project.findUnique({ where: { id: projectId }, select: { aiProvider: true } });
  return {
    platformEnabled: settings?.aiEnabled ?? false,
    projectProvider: project?.aiProvider ?? null,
    dailyLimit: settings?.aiDailyLimit ?? 0,
  };
}
