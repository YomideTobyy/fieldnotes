import { randomInt } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  JOIN_CODE_ALPHABET,
  JOIN_CODE_LENGTH,
  suggestParticipantPrefix,
  type CreateProjectInput,
  type ProjectDetail,
  type ProjectMember,
  type ProjectRole,
  type ProjectSummary,
  type PublicUser,
  type UpdateProjectInput,
} from '@fieldnotes/shared';
import { Prisma } from '@fieldnotes/db';
import type { Membership } from '../auth/authenticated-request.js';
import { ipBucket } from '../auth/client-ip.js';
import { RateLimiter } from '../auth/rate-limiter.service.js';
import { isUniqueViolation } from '../common/database-errors.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';

type ProjectRow = Prisma.ProjectGetPayload<object>;

/** Generates a join code: cryptographically random, from letters that can't be confused. */
export function newJoinCode(): string {
  return Array.from({ length: JOIN_CODE_LENGTH }, () => JOIN_CODE_ALPHABET[randomInt(JOIN_CODE_ALPHABET.length)]).join('');
}

/**
 * Research projects and who belongs to them. Every method that works on one
 * project takes the caller's Membership (checked by AccessGuard) and uses
 * only its projectId.
 */
@Injectable()
export class ProjectsService {
  /** LEAD_SIGNUP: "open" lets anyone create projects. (Public so tests can switch it.) */
  leadSignup: 'open' | 'closed';
  private readonly windowMs: number;
  private readonly joinPerIp: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly limiter: RateLimiter,
    config: ConfigService<Env, true>,
  ) {
    this.leadSignup = config.get('LEAD_SIGNUP', { infer: true });
    this.windowMs = config.get('RATE_LIMIT_WINDOW_MINUTES', { infer: true }) * 60_000;
    this.joinPerIp = config.get('JOIN_LIMIT_PER_IP', { infer: true });
  }

  /** Whether this account may start projects: the platform owner always; others if LEAD_SIGNUP=open. */
  canCreateProjects(user: PublicUser): boolean {
    return user.isPlatformOwner || this.leadSignup === 'open';
  }

  /** Creates a project; its creator becomes its first OWNER. */
  async create(user: PublicUser, input: CreateProjectInput): Promise<ProjectDetail> {
    if (!this.canCreateProjects(user)) {
      throw new ForbiddenException(
        'Starting new projects is turned off on this server. Ask its owner to create one, or join a project with its code.',
      );
    }
    const project = await this.prisma.project.create({
      data: {
        name: input.name,
        description: input.description || null,
        // The creator gets a participant prefix at once (Phase 9), so they can add
        // participants without a trip to the Team page; editable there.
        members: { create: { userId: user.id, role: 'OWNER', participantPrefix: suggestParticipantPrefix(input.name) } },
      },
    });
    return toDetail(project, 'OWNER', 1);
  }

  /** The caller's projects, with their role in each; alphabetical. */
  async listMine(userId: string): Promise<ProjectSummary[]> {
    const memberships = await this.prisma.projectMember.findMany({
      where: { userId },
      include: { project: true },
      orderBy: [{ project: { name: 'asc' } }, { projectId: 'asc' }],
    });
    return memberships.map((m) => toSummary(m.project, m.role));
  }

  async get(membership: Membership): Promise<ProjectDetail> {
    const project = await this.prisma.project.findUniqueOrThrow({ where: { id: membership.projectId } });
    const memberCount = await this.prisma.projectMember.count({ where: { projectId: project.id } });
    return toDetail(project, membership.role, memberCount);
  }

  async update(membership: Membership, input: UpdateProjectInput): Promise<ProjectDetail> {
    await this.prisma.project.update({
      where: { id: membership.projectId },
      data: { name: input.name, description: input.description === undefined ? undefined : input.description || null },
    });
    return this.get(membership);
  }

  /** Turns joining by code on with a new code, or replaces the code (the old one stops working). */
  async replaceJoinCode(membership: Membership): Promise<ProjectDetail> {
    // Codes are unique across projects (a code names its project). A clash
    // among 850 billion codes is unlikely, but simply try another one.
    for (let attempt = 0; ; attempt += 1) {
      try {
        await this.prisma.project.update({
          where: { id: membership.projectId },
          data: { joinCode: newJoinCode(), joinCodeCreatedAt: new Date() },
        });
        return this.get(membership);
      } catch (error) {
        if (attempt < 5 && isUniqueViolation(error, 'Project_joinCode_key')) continue;
        throw error;
      }
    }
  }

  /** Turns joining by code off. Members stay members. */
  async turnOffJoinCode(membership: Membership): Promise<void> {
    await this.prisma.project.update({
      where: { id: membership.projectId },
      data: { joinCode: null, joinCodeCreatedAt: null },
    });
  }

  /** Research leads first, then by name. */
  async members(membership: Membership): Promise<ProjectMember[]> {
    const rows = await this.prisma.projectMember.findMany({
      where: { projectId: membership.projectId },
      include: { user: { select: { name: true, email: true, isActive: true } } },
      orderBy: [{ role: 'asc' }, { user: { name: 'asc' } }, { userId: 'asc' }],
    });
    return rows.map((m) => ({
      userId: m.userId,
      name: m.user.name,
      email: m.user.email,
      role: m.role,
      participantPrefix: m.participantPrefix,
      isActive: m.user.isActive,
      joinedAt: m.createdAt.toISOString(),
    }));
  }

  /**
   * Promotes to or demotes from OWNER, and/or sets the member's participant
   * prefix (unique in the project; null clears it). A project always keeps at
   * least one active OWNER.
   */
  async updateMember(
    membership: Membership,
    userId: string,
    change: { role?: ProjectRole; participantPrefix?: string | null },
  ): Promise<ProjectMember[]> {
    await this.inProjectTransaction(membership, async (tx) => {
      const target = await findMember(tx, membership.projectId, userId);
      if (change.role && target.role === 'OWNER' && change.role !== 'OWNER') {
        await assertAnotherOwner(tx, membership.projectId, userId);
      }
      if (change.role === 'OWNER' && target.role !== 'OWNER') {
        // Waits for a research lead's reset link being made or used for this
        // person elsewhere (it locks their account row), so a promotion can't
        // slip past that check (Phase 9 review).
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId}::uuid FOR SHARE`;
      }
      if (change.participantPrefix) {
        const holder = await tx.projectMember.findFirst({
          where: { projectId: membership.projectId, participantPrefix: change.participantPrefix, userId: { not: userId } },
          select: { userId: true },
        });
        if (holder) {
          throw new ConflictException(`Another member of this project already uses the prefix ${change.participantPrefix}.`);
        }
      }
      await tx.projectMember.update({
        where: { projectId_userId: { projectId: membership.projectId, userId } },
        data: { role: change.role, participantPrefix: change.participantPrefix },
      });
    });
    return this.members(membership);
  }

  /**
   * Removes someone from the project: they lose access at once (their
   * submissions stay, as part of the project's data). The last OWNER can't be
   * removed. If joining by code is on, the code is replaced: the person still
   * knows the old one, and could otherwise simply join again.
   */
  async removeMember(membership: Membership, userId: string): Promise<{ joinCodeReplaced: boolean }> {
    return this.inProjectTransaction(membership, async (tx) => {
      const target = await findMember(tx, membership.projectId, userId);
      if (target.role === 'OWNER') {
        await assertAnotherOwner(tx, membership.projectId, userId);
      }
      await tx.projectMember.delete({
        where: { projectId_userId: { projectId: membership.projectId, userId } },
      });
      const project = await tx.project.findUniqueOrThrow({ where: { id: membership.projectId }, select: { joinCode: true } });
      if (!project.joinCode || userId === membership.userId) return { joinCodeReplaced: false };
      for (let attempt = 0; ; attempt += 1) {
        const code = newJoinCode();
        const clash = await tx.project.findUnique({ where: { joinCode: code }, select: { id: true } });
        if (clash && attempt < 5) continue;
        await tx.project.update({ where: { id: membership.projectId }, data: { joinCode: code, joinCodeCreatedAt: new Date() } });
        return { joinCodeReplaced: true };
      }
    });
  }

  /**
   * Leaves the project yourself (Phase 9). Anyone may leave, except the last
   * active research lead: a project always keeps one. What you collected stays
   * in the project (submissions are never deleted). The join code is kept:
   * you left by choice, and rejoining is up to the research leads' code.
   */
  async leave(membership: Membership): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // The same lock as other member changes, so two leads can't both leave at once.
      await tx.$queryRaw`SELECT "id" FROM "Project" WHERE "id" = ${membership.projectId}::uuid FOR UPDATE`;
      const me = await findMember(tx, membership.projectId, membership.userId);
      if (me.role === 'OWNER') {
        await assertAnotherOwner(tx, membership.projectId, membership.userId);
      }
      await tx.projectMember.delete({
        where: { projectId_userId: { projectId: membership.projectId, userId: membership.userId } },
      });
    });
  }

  /**
   * Joins the project whose join code this is, as a COLLECTOR. Someone who
   * already belongs keeps their role. Every attempt, right or wrong, counts
   * against the caller's IP and account, so codes can't be found by guessing.
   */
  async join(user: PublicUser, code: string, ip: string): Promise<ProjectSummary> {
    const message = 'Too many attempts to join a project.';
    this.limiter.consume(`join-ip:${ipBucket(ip)}`, this.joinPerIp, this.windowMs, message);
    this.limiter.consume(`join-user:${user.id}`, this.joinPerIp, this.windowMs, message);

    return this.prisma.$transaction(async (tx) => {
      // FOR SHARE: a code being replaced or turned off at this moment waits
      // for this join (or this join waits and then no longer finds the code).
      const [found] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Project" WHERE "joinCode" = ${code} FOR SHARE`;
      if (!found) {
        throw new NotFoundException("That code doesn't match any project. Check it with your research lead.");
      }
      const existing = await tx.projectMember.findUnique({
        where: { projectId_userId: { projectId: found.id, userId: user.id } },
      });
      const role = existing?.role ?? 'COLLECTOR';
      if (!existing) {
        // ON CONFLICT DO NOTHING: two joins by the same person at the same
        // moment both succeed (one row), instead of the second failing.
        await tx.projectMember.createMany({ data: [{ projectId: found.id, userId: user.id, role }], skipDuplicates: true });
      }
      const project = await tx.project.findUniqueOrThrow({ where: { id: found.id } });
      return toSummary(project, role);
    });
  }

  /**
   * Runs a change to a project's members with the project's row locked, so
   * two OWNERs demoting each other at the same moment take turns. The acting
   * OWNER is re-checked inside the lock: AccessGuard checked them when the
   * request arrived, but they may have been demoted or removed while waiting.
   */
  private inProjectTransaction<T>(actor: Membership, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Project" WHERE "id" = ${actor.projectId}::uuid FOR UPDATE`;
      const current = await tx.projectMember.findUnique({
        where: { projectId_userId: { projectId: actor.projectId, userId: actor.userId } },
        select: { role: true },
      });
      if (current?.role !== 'OWNER') {
        throw new ForbiddenException('You are no longer a research lead of this project.');
      }
      return work(tx);
    });
  }
}

async function findMember(tx: Prisma.TransactionClient, projectId: string, userId: string) {
  const member = await tx.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } });
  if (!member) {
    throw new NotFoundException('That person is not a member of this project.');
  }
  return member;
}

/** Refuses a change that would leave the project without an active research lead. */
async function assertAnotherOwner(tx: Prisma.TransactionClient, projectId: string, excludedUserId: string) {
  // Deactivated accounts don't count: they can't lead anything until reactivated.
  const others = await tx.projectMember.count({
    where: { projectId, role: 'OWNER', userId: { not: excludedUserId }, user: { isActive: true } },
  });
  if (others === 0) {
    throw new ConflictException('A project must always have at least one active research lead.');
  }
}

function toSummary(project: ProjectRow, role: ProjectRole): ProjectSummary {
  return {
    id: project.id,
    name: project.name,
    description: project.description,
    createdAt: project.createdAt.toISOString(),
    role,
  };
}

function toDetail(project: ProjectRow, role: ProjectRole, memberCount: number): ProjectDetail {
  const owner = role === 'OWNER';
  return {
    ...toSummary(project, role),
    // Only research leads see the code (field workers could otherwise hand it on).
    joinCode: owner ? project.joinCode : null,
    joinCodeCreatedAt: owner ? (project.joinCodeCreatedAt?.toISOString() ?? null) : null,
    memberCount,
  };
}
