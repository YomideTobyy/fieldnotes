import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  emailConfig,
  FORGOT_PASSWORD_ANSWER,
  NO_EMAIL_RECOVERY,
  normalizeEmail,
  RESET_LINK_HOURS,
  type PublicUser,
  type RecoveryOptions,
  type PasswordResetAuditEntry,
  type PasswordResetMethod,
  type ResetLinkResponse,
  type ResetTokenStatus,
} from '@fieldnotes/shared';
import { Prisma } from '@fieldnotes/db';
import type { Membership } from '../auth/authenticated-request.js';
import { ipBucket } from '../auth/client-ip.js';
import { RateLimiter } from '../auth/rate-limiter.service.js';
import { SessionsService } from '../auth/sessions.service.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { JobQueues } from '../queues/job-queues.js';
import { PasswordService } from '../users/password.service.js';
import { ACCOUNT_CHANGES_LOCK } from '../users/users.service.js';

/** How many links one person may make, and how many one account may receive, per rate-limit window. */
const LINKS_PER_ACTOR = 20;
const LINKS_PER_TARGET = 5;
/** Attempts to use or check a link, per address, per window. */
const USES_PER_IP = 20;
const CHECKS_PER_IP = 60;
/** "Forgot password?" requests per address, and emails per account, per window. */
const FORGOT_PER_IP = 10;
const FORGOT_PER_EMAIL = 3;
/** Phase 9g: "Send reset email" by the platform owner, per owner and per account, per window. */
const OWNER_EMAILS_PER_ACTOR = 20;
const OWNER_EMAILS_PER_TARGET = 3;

/**
 * Links the platform owner made before Phase 9g. They no longer work: the
 * platform owner must have no way to use anyone else's reset link.
 */
const RETIRED_METHODS = ['OWNER_LINK'] as const;

const logger = new Logger('PasswordReset');

/** A token is 32 random bytes: unguessable, so a fast SHA-256 hash is enough to store it (like refresh tokens). */
export const hashResetToken = (token: string) => createHash('sha256').update(token).digest('hex');

const ANOTHER_PROJECT =
  'This person is also in another project; they must use email recovery ("Forgot password?"), or ask the platform owner to send them a reset email.';
const ONLY_BY_EMAIL =
  'This password can only be reset by email right now. They can use "Forgot password?" on the sign-in page.';
/** A lead's link whose rule no longer holds when it is opened (the person joined another project, the lead stepped down...). */
const LEAD_LINK_NO_LONGER_VALID =
  'This link no longer works: the research lead who made it can no longer reset this account. Use "Forgot password?" by email, or ask the platform owner to send you a reset email.';

/**
 * Password recovery (Phase 9): one-time links made by a research lead (for a
 * field worker), shown once to be passed on by hand; reset links sent by
 * email (asked for by the person, or by the platform owner for them); and the
 * record of every reset.
 *
 * The platform owner (Phase 9g) never gets a link and never sets a password:
 * "Send reset email" only has the worker email the normal link to the
 * account's own address. Neither the link nor the token comes back here.
 *
 * Why a lead's power is limited: an account is shared across projects. If a
 * lead could reset the password of someone who is also in another project,
 * the lead could sign in as them and read that other project. So a lead may
 * only reset someone whose EVERY project is one the lead leads, and never a
 * research lead (or the platform owner).
 */
@Injectable()
export class PasswordResetService {
  private readonly windowMs: number;
  /** Phase 9d: is "Forgot password?" by email on (all SMTP_ settings set)? Public so tests can switch it. */
  emailEnabled: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionsService,
    private readonly limiter: RateLimiter,
    private readonly queues: JobQueues,
    config: ConfigService<Env, true>,
  ) {
    this.windowMs = config.get('RATE_LIMIT_WINDOW_MINUTES', { infer: true }) * 60_000;
    // validateEnv has already refused half a setup; here it is on or off.
    this.emailEnabled = emailConfig(process.env).status === 'on';
  }

  recoveryOptions(): RecoveryOptions {
    return { email: this.emailEnabled };
  }

  /**
   * "Forgot password?" by email. The answer is the same, and comes as fast,
   * whether or not the account exists: looking it up and queueing the email
   * happen after the answer is decided, without waiting for them. So nobody
   * can use this to find out who has an account.
   */
  forgotPassword(email: string, ip: string): { message: string } {
    if (!this.emailEnabled) throw new NotFoundException(`Password recovery by email is off on this server. ${NO_EMAIL_RECOVERY}`);
    // Too many from one address: refused openly (this says nothing about any account).
    this.limiter.consume(`forgot-ip:${ipBucket(ip)}`, FORGOT_PER_IP, this.windowMs, 'Too many requests. Try again later.');
    // Too many for one email: silently send nothing more (the answer stays the same).
    let send = true;
    try {
      this.limiter.consume(`forgot-email:${normalizeEmail(email)}`, FORGOT_PER_EMAIL, this.windowMs, '');
    } catch {
      send = false;
    }
    if (send) {
      void this.queueResetEmail(normalizeEmail(email)).catch((error: unknown) =>
        logger.warn(`Could not queue a password reset email: ${(error as Error).message}`),
      );
    }
    return { message: FORGOT_PASSWORD_ANSWER };
  }

  /** The platform owner's "Send test email", to their own address. */
  async sendTestEmail(actor: PublicUser): Promise<{ sentTo: string }> {
    if (!this.emailEnabled) throw new ConflictException('Email is not set up on this server (no SMTP_ settings).');
    this.limiter.consume(`test-email:${actor.id}`, 5, this.windowMs, 'Too many test emails. Try again later.');
    await this.queues.addTestEmail(actor.id);
    return { sentTo: actor.email };
  }

  private async queueResetEmail(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email }, select: { id: true, isActive: true } });
    if (user?.isActive) await this.queues.addPasswordResetEmail(user.id);
  }

  /** A research lead makes a link for a field worker of their project. */
  async createLeadLink(membership: Membership, targetId: string): Promise<ResetLinkResponse> {
    this.limitLinks(membership.userId, targetId);
    return this.prisma.$transaction(async (tx) => {
      // The same lock as other member changes in this project.
      await tx.$queryRaw`SELECT "id" FROM "Project" WHERE "id" = ${membership.projectId}::uuid FOR UPDATE`;
      if (targetId === membership.userId) {
        throw new BadRequestException('To change your own password, use your Account page.');
      }
      await this.assertLeadMayReset(tx, membership.userId, membership.projectId, targetId);
      return this.issue(tx, targetId, 'LEAD_LINK', membership.userId, membership.projectId);
    });
  }

  /**
   * The safety rule for a research lead's reset link, checked when the link is
   * made AND again when it is used (the person may have joined or started
   * another project in between, or the lead may have stopped being a lead).
   *
   * It first locks the person's account row: joining or starting a project
   * (a new membership refers to that row) and being promoted (which takes a
   * share lock on it, see ProjectsService.updateMember) wait until this
   * transaction ends, so nothing can change their projects mid-check.
   */
  private async assertLeadMayReset(tx: Prisma.TransactionClient, leadId: string, projectId: string, targetId: string) {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${targetId}::uuid FOR UPDATE`;
    const actor = await tx.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: leadId } },
      select: { role: true, user: { select: { isActive: true } } },
    });
    if (actor?.role !== 'OWNER' || !actor.user.isActive) {
      throw new ForbiddenException('You are no longer a research lead of this project.');
    }
    const member = await tx.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: targetId } },
      select: { user: { select: { isActive: true, isPlatformOwner: true, mustResetByEmail: true } } },
    });
    if (!member) throw new NotFoundException('That person is not a member of this project.');
    if (!member.user.isActive) {
      throw new ConflictException('This account is deactivated. Ask the platform owner.');
    }
    if (member.user.isPlatformOwner) {
      throw new ForbiddenException("The platform owner's password can't be reset here. They can use email recovery or the recovery script on the server.");
    }
    // After an email change was undone, only the person's own mailbox counts.
    if (member.user.mustResetByEmail) throw new ForbiddenException(ONLY_BY_EMAIL);
    // Never a research lead. Said openly only where this lead can see it
    // anyway (a project they lead too); elsewhere it is "another project", so
    // a lead learns nothing more about projects they aren't in.
    const leadsWithMe = await tx.projectMember.count({
      where: { userId: targetId, role: 'OWNER', project: { members: { some: { userId: leadId, role: 'OWNER' } } } },
    });
    if (leadsWithMe > 0) {
      throw new ForbiddenException("A research lead's password can't be reset by another research lead. They can use email recovery, or ask the platform owner to send them a reset email.");
    }
    // Every project of theirs must be one this lead leads (this also covers
    // leading a project this lead isn't in).
    const elsewhere = await tx.projectMember.count({
      where: { userId: targetId, project: { members: { none: { userId: leadId, role: 'OWNER' } } } },
    });
    if (elsewhere > 0) throw new ForbiddenException(ANOTHER_PROJECT);
  }

  /**
   * The platform owner's "Send reset email" (Phase 9g): the worker emails the
   * normal one-hour reset link to the account's OWN address. The owner gets
   * back only "sent"; the link is made in the worker and never returned,
   * stored or logged anywhere the owner can reach. Recorded (who asked, for
   * whom, when) before anything is queued, and the person sees it.
   */
  async sendResetEmailFor(actorId: string, targetId: string): Promise<{ message: string }> {
    if (!this.emailEnabled) {
      throw new ConflictException('Password recovery by email is off on this server (no SMTP_ settings), so no reset email can be sent.');
    }
    const message = 'Too many reset emails. Try again later.';
    this.limiter.consume(`owner-email-actor:${actorId}`, OWNER_EMAILS_PER_ACTOR, this.windowMs, message);
    this.limiter.consume(`owner-email-target:${targetId}`, OWNER_EMAILS_PER_TARGET, this.windowMs, message);
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ACCOUNT_CHANGES_LOCK}))`;
      const actor = await tx.user.findUnique({ where: { id: actorId }, select: { isPlatformOwner: true, isActive: true } });
      if (!actor?.isActive || !actor.isPlatformOwner) throw new ForbiddenException('You are no longer an active platform owner.');
      const target = await tx.user.findUnique({ where: { id: targetId }, select: { isActive: true } });
      if (!target) throw new NotFoundException(`User ${targetId} not found.`);
      if (targetId === actorId) {
        throw new BadRequestException('For your own password, use your Account page, or "Forgot password?" on the sign-in page.');
      }
      if (!target.isActive) throw new ConflictException('This account is deactivated: reactivate it first.');
      await tx.passwordResetAudit.create({ data: { event: 'LINK_CREATED', method: 'OWNER_EMAIL', actorId, targetId } });
    });
    await this.queues.addPasswordResetEmail(targetId, actorId);
    return { message: "Sent. The reset link goes only to that account's own email address; it works once, for 1 hour." };
  }

  /** Is this link still good? (For the page that opens it: shows whose password it changes.) */
  async check(token: string, ip: string): Promise<ResetTokenStatus> {
    this.limiter.consume(`reset-check-ip:${ipBucket(ip)}`, CHECKS_PER_IP, this.windowMs, 'Too many attempts. Try again later.');
    const found = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: hashResetToken(token) },
      select: { usedAt: true, expiresAt: true, method: true, user: { select: { email: true, isActive: true } } },
    });
    if (!found || found.usedAt || found.expiresAt <= new Date() || !found.user.isActive) return { valid: false };
    if ((RETIRED_METHODS as readonly string[]).includes(found.method)) return { valid: false };
    return { valid: true, email: found.user.email, expiresAt: found.expiresAt.toISOString() };
  }

  /**
   * Chooses a new password with a link. The link works once: claiming it and
   * changing the password happen in one transaction. Every sign-in of the
   * account ends, and its other unused links stop working.
   */
  async useToken(token: string, password: string, ip: string): Promise<void> {
    this.limiter.consume(`reset-use-ip:${ipBucket(ip)}`, USES_PER_IP, this.windowMs, 'Too many attempts. Try again later.');
    const passwordHash = await this.passwords.hash(password);
    const tokenHash = hashResetToken(token);
    await this.prisma.$transaction(async (tx) => {
      // The account first, then its links: the same order as everything else
      // that changes a password or an address, so they wait for each other
      // instead of blocking each other.
      await tx.$queryRaw`
        SELECT "id" FROM "User" WHERE "id" = (SELECT "userId" FROM "PasswordResetToken" WHERE "tokenHash" = ${tokenHash}) FOR UPDATE`;
      const pending = await tx.passwordResetToken.findUnique({
        where: { tokenHash },
        select: { userId: true, method: true, createdById: true, projectId: true, usedAt: true, expiresAt: true, user: { select: { isActive: true } } },
      });
      // A research lead's link: the rule must still hold now, not only when it was made.
      const live = pending && !pending.usedAt && pending.expiresAt > new Date() && pending.user.isActive;
      if (live && pending.method === 'LEAD_LINK') {
        // Without its maker or project the rule can't be checked: refuse (fails closed).
        if (!pending.createdById || !pending.projectId) throw new ForbiddenException(LEAD_LINK_NO_LONGER_VALID);
        try {
          await this.assertLeadMayReset(tx, pending.createdById, pending.projectId, pending.userId);
        } catch (error) {
          if (!(error instanceof HttpException)) throw error;
          throw new ForbiddenException(LEAD_LINK_NO_LONGER_VALID);
        }
      }
      const claimed = await tx.passwordResetToken.updateMany({
        where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() }, user: { isActive: true }, method: { notIn: [...RETIRED_METHODS] } },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException('This link has expired or was already used. Ask for a new one.');
      }
      const link = pending!;
      await tx.user.update({ where: { id: link.userId }, data: { passwordHash, mustResetByEmail: false } });
      await this.sessions.revokeAllForUser(link.userId, 'password_reset', tx);
      await tx.passwordResetToken.deleteMany({ where: { userId: link.userId, usedAt: null } });
      // An email change still waiting was asked for with the old password (Phase 10).
      await tx.emailChange.deleteMany({ where: { userId: link.userId, usedAt: null } });
      await tx.passwordResetAudit.create({
        data: {
          event: 'PASSWORD_CHANGED',
          method: link.method,
          actorId: link.createdById,
          targetId: link.userId,
          projectId: link.projectId,
        },
      });
    });
  }

  /**
   * The reset record of one account, newest first: for that person, and for
   * the platform owner. The platform owner's view leaves out project names
   * and which research lead made a link (a project's name can itself say
   * something about its research, and who leads whom is project information:
   * the platform owner sees nothing of projects they are not in).
   */
  async auditFor(targetId: string, view: 'self' | 'platform-owner' = 'self'): Promise<PasswordResetAuditEntry[]> {
    const rows = await this.prisma.passwordResetAudit.findMany({
      where: { targetId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        event: true,
        method: true,
        createdAt: true,
        projectId: true,
        actor: { select: { id: true, name: true, email: true } },
        target: { select: { id: true, name: true, email: true } },
      },
    });
    const projectIds =
      view === 'self' ? [...new Set(rows.map((r) => r.projectId).filter((id): id is string => id !== null))] : [];
    const projects = projectIds.length
      ? await this.prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } })
      : [];
    const nameOf = new Map(projects.map((p) => [p.id, p.name]));
    return rows.map((row) => ({
      id: row.id,
      event: row.event,
      method: row.method,
      createdAt: row.createdAt.toISOString(),
      actor: view === 'platform-owner' && row.method === 'LEAD_LINK' ? null : row.actor,
      byResearchLead: row.method === 'LEAD_LINK',
      target: row.target,
      projectName: view === 'self' && row.projectId ? (nameOf.get(row.projectId) ?? null) : null,
    }));
  }

  private limitLinks(actorId: string, targetId: string) {
    const message = 'Too many reset links. Try again later.';
    this.limiter.consume(`reset-link-actor:${actorId}`, LINKS_PER_ACTOR, this.windowMs, message);
    this.limiter.consume(`reset-link-target:${targetId}`, LINKS_PER_TARGET, this.windowMs, message);
  }

  /**
   * Makes a new link (older unused ones for the same account stop working)
   * and records it. Only the hash is stored; the token is returned once.
   */
  private async issue(
    tx: Prisma.TransactionClient,
    userId: string,
    method: PasswordResetMethod,
    actorId: string | null,
    projectId: string | null,
    lifetimeMs = RESET_LINK_HOURS * 3_600_000,
  ): Promise<ResetLinkResponse> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + lifetimeMs);
    await tx.passwordResetToken.deleteMany({ where: { userId, usedAt: null } });
    await tx.passwordResetToken.create({
      data: { userId, tokenHash: hashResetToken(token), method, createdById: actorId, projectId, expiresAt },
    });
    await tx.passwordResetAudit.create({ data: { event: 'LINK_CREATED', method, actorId, targetId: userId, projectId } });
    return { token, expiresAt: expiresAt.toISOString() };
  }
}
