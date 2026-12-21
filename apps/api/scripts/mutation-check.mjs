// Mutation check for authorization (Phase 5): removes each access check in
// turn, runs the tests that should notice, and reports whether they did.
// A check whose removal no test notices is an untested check.
//
//   node apps/api/scripts/mutation-check.mjs --check (from the repository root)
//   node scripts/mutation-check.mjs                 (from apps/api; needs Postgres + Redis like pnpm test)
//
// Every file is restored afterwards, even if the run is interrupted by an error.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const apiDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const absolute = (file) => resolve(apiDir, file);

const isolation = ['test/isolation.e2e.test.ts'];
const projects = ['test/projects.e2e.test.ts'];
const account = ['test/account.e2e.test.ts'];
const removal = ['test/removal.e2e.test.ts'];

/** [what is removed, file, text to find (must occur once), replacement, test files] */
const mutations = [
  ['guard: membership not required', 'src/auth/access.guard.ts',
    `      if (!member) {\n        throw new NotFoundException('Project not found.');\n      }`,
    `      if (!member) {\n        request.membership = { projectId, userId: user.id, role: 'OWNER' };\n        return true;\n      }`, isolation],
  ['guard: role not checked', 'src/auth/access.guard.ts', 'if (!roles.includes(member.role)) {', 'if (false) {', isolation],
  ['guard: platform owner not checked', 'src/auth/access.guard.ts', 'if (platformOwner && !user.isPlatformOwner) {', 'if (false) {', ['test/users.e2e.test.ts']],
  ['forms: findOne not limited to the project', 'src/forms/forms.service.ts', 'where: { id, projectId },', 'where: { id },', isolation],
  ['forms: changes not limited to the project', 'src/forms/forms.service.ts', ' AND "projectId" = ${projectId}::uuid', '', isolation],
  ['forms: list not limited to the project', 'src/forms/forms.service.ts', `      where: { projectId },\n      orderBy: { createdAt: 'desc' },`, `      orderBy: { createdAt: 'desc' },`, isolation],
  ['submissions: not limited to the project', 'src/submissions/submissions.service.ts', 'formVersion: { form: { projectId: membership.projectId } },', '', isolation],
  ['submissions: field worker sees everyone', 'src/submissions/submissions.service.ts', "...(membership.role === 'COLLECTOR' ? { enumeratorId: membership.userId } : {}),", '', ['test/submissions.e2e.test.ts']],
  ['CSV export: form not checked against the project', 'src/submissions/submissions.service.ts',
    "const form = inProject ? await loadExportForm(this.prisma, formId) : ({ status: 'not_found' } as const);",
    'const form = await loadExportForm(this.prisma, formId);', isolation],
  ['exports: request not checked against the project', 'src/exports/exports.service.ts',
    "const form = inProject ? await loadExportForm(this.prisma, formId) : ({ status: 'not_found' } as const);",
    'const form = await loadExportForm(this.prisma, formId);', isolation],
  ['exports: list not limited', 'src/exports/exports.service.ts', 'where: { formId: query.formId, form: { projectId } },', 'where: { formId: query.formId },', isolation],
  ['exports: findOne/download not limited', 'src/exports/exports.service.ts', 'where: { id, form: { projectId } }', 'where: { id }', isolation],
  ['analyses: request/preview not checked', 'src/analyses/analyses.service.ts',
    `    const found: AnalysisQuestion = inProject\n      ? await loadAnalysisQuestion(this.prisma, formId, questionId)\n      : { status: 'form_not_found' };`,
    '    const found: AnalysisQuestion = await loadAnalysisQuestion(this.prisma, formId, questionId);', isolation],
  ['analyses: list not limited', 'src/analyses/analyses.service.ts', 'where: { projectId, formId: query.formId, scope: query.scope },', 'where: { formId: query.formId, scope: query.scope },', isolation],
  ['analyses: findOne not limited', 'src/analyses/analyses.service.ts', 'where: { id, projectId }, select: viewSelect', 'where: { id }, select: viewSelect', isolation],
  ['analyses: participant codes from other projects shown', 'src/analyses/analyses.service.ts', 'where: { id: { in: ids }, projectId }', 'where: { id: { in: ids } }', ['test/themes.e2e.test.ts']],
  ['sync: forms of every project sent', 'src/sync/sync.service.ts', 'where: { publishedAt: { not: null }, OR: scopes },', 'where: { publishedAt: { not: null } },', isolation],
  ['sync: uploads to any project accepted', 'src/sync/sync.service.ts', 'where: { id: { in: versionIds }, form: { projectId: { in: projectIds } } },', 'where: { id: { in: versionIds } },', isolation],
  ['projects: join code shown to field workers', 'src/projects/projects.service.ts', "const owner = role === 'OWNER';", 'const owner = true;', isolation],
  ['projects: list shows every project', 'src/projects/projects.service.ts',
    `    const memberships = await this.prisma.projectMember.findMany({\n      where: { userId },`,
    `    const memberships = await this.prisma.projectMember.findMany({\n      where: {},`, isolation],
  ['projects: acting lead not re-checked under the lock', 'src/projects/projects.service.ts', "if (current?.role !== 'OWNER') {", 'if (false) {', projects],
  ['projects: last research lead can go', 'src/projects/projects.service.ts', '  if (others === 0) {', '  if (false) {', projects],
  // Phase 9: your own account and leaving a project.
  ['leave: the last research lead can leave', 'src/projects/projects.service.ts', "      if (me.role === 'OWNER') {", '      if (false) {', account],
  ['leave route without a project check', 'src/projects/projects.controller.ts', "  @ProjectRoles('OWNER', 'COLLECTOR')\n  async leave(", '  async leave(', isolation],
  ['password change without the current password', 'src/me/me.service.ts', 'if (!(await this.passwords.verify(row.passwordHash, input.currentPassword))) {', 'if (false) {', account],
  ['password change keeps the other sign-ins', 'src/me/me.service.ts', "await this.sessions.revokeOthersForUser(user.id, sessionId, 'password_changed', tx)", '0', account],
  ['password change not rate limited', 'src/me/me.service.ts', "    this.limiter.consume(key, this.failuresPerUser, this.windowMs, 'Too many wrong passwords. Try again later.');", '', account],
  ['"other devices" sign-out also ends this sign-in', 'src/auth/sessions.service.ts', 'where: { userId, revokedAt: null, id: { not: keepSessionId } },', 'where: { userId, revokedAt: null },', account],
  // Phase 9c: reset links.
  ['reset link: other projects not checked', 'src/password-reset/password-reset.service.ts', '    if (elsewhere > 0) throw new ForbiddenException(ANOTHER_PROJECT);', '', ['test/password-reset.e2e.test.ts']],
  ['reset link: research leads can be reset', 'src/password-reset/password-reset.service.ts', '    if (leadsWithMe > 0) {', '    if (false) {', ['test/password-reset.e2e.test.ts']],
  ['reset link: platform owner can be reset by a lead', 'src/password-reset/password-reset.service.ts', '    if (member.user.isPlatformOwner) {', '    if (false) {', ['test/password-reset.e2e.test.ts']],
  ['reset link: target need not be in the project', 'src/password-reset/password-reset.service.ts', "    if (!member) throw new NotFoundException('That person is not a member of this project.');", '    if (!member) return;', ['test/password-reset.e2e.test.ts', 'test/isolation.e2e.test.ts']],
  ['reset link: acting lead not re-checked', 'src/password-reset/password-reset.service.ts', "    if (actor?.role !== 'OWNER' || !actor.user.isActive) {", '    if (false) {', ['test/password-reset.e2e.test.ts']],
  // From the Phase 9 review: the rule holds when a link is used, not only when it is made.
  ['reset link: not re-checked when used', 'src/password-reset/password-reset.service.ts', "      if (live && pending.method === 'LEAD_LINK'", "      if (false && live && pending.method === 'LEAD_LINK'", ['test/password-reset.e2e.test.ts']],
  ['reset link: a deactivated lead still counts', 'src/password-reset/password-reset.service.ts', "    if (actor?.role !== 'OWNER' || !actor.user.isActive) {", "    if (actor?.role !== 'OWNER') {", ['test/password-reset.e2e.test.ts']],
  ['promotion does not wait for a link check', 'src/projects/projects.service.ts', '        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId}::uuid FOR SHARE`;\n', '', ['test/password-reset.e2e.test.ts']],
  ['changing your password keeps waiting links', 'src/me/me.service.ts', '      await tx.passwordResetToken.deleteMany({ where: { userId: user.id, usedAt: null } });\n', '', ['test/password-reset.e2e.test.ts']],
  ['deactivation keeps waiting links', 'src/users/users.service.ts', '      await tx.passwordResetToken.deleteMany({ where: { userId: id, usedAt: null } });', '', ['test/password-reset.e2e.test.ts']],
  ['reset link: works more than once', 'src/password-reset/password-reset.service.ts', 'where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() }, user: { isActive: true }, method: { notIn: [...RETIRED_METHODS] } },', 'where: { tokenHash, expiresAt: { gt: new Date() }, user: { isActive: true }, method: { notIn: [...RETIRED_METHODS] } },', ['test/password-reset.e2e.test.ts']],
  ['reset link: works after expiry', 'src/password-reset/password-reset.service.ts', 'where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() }, user: { isActive: true }, method: { notIn: [...RETIRED_METHODS] } },', 'where: { tokenHash, usedAt: null, user: { isActive: true }, method: { notIn: [...RETIRED_METHODS] } },', ['test/password-reset.e2e.test.ts']],
  ['reset link: sign-ins survive the reset', 'src/password-reset/password-reset.service.ts', "      await this.sessions.revokeAllForUser(link.userId, 'password_reset', tx);", '', ['test/password-reset.e2e.test.ts']],
  ['reset link: older links keep working', 'src/password-reset/password-reset.service.ts', '    await tx.passwordResetToken.deleteMany({ where: { userId, usedAt: null } });', '', ['test/password-reset.e2e.test.ts']],
  ['reset link: route open to field workers', 'src/password-reset/password-reset.controller.ts', "  @Post('projects/:projectId/members/:userId/reset-link')\n  @ProjectRoles('OWNER')", "  @Post('projects/:projectId/members/:userId/reset-link')\n  @ProjectRoles('OWNER', 'COLLECTOR')", ['test/password-reset.e2e.test.ts']],
  ['send reset email: open to everyone', 'src/password-reset/password-reset.controller.ts', "  @Post('users/:id/send-reset-email')\n  @PlatformOwner()", "  @Post('users/:id/send-reset-email')", ['test/password-reset.e2e.test.ts']],
  ['reset record open to everyone', 'src/password-reset/password-reset.controller.ts', "  @Get('users/:id/password-resets')\n  @PlatformOwner()", "  @Get('users/:id/password-resets')", ['test/password-reset.e2e.test.ts']],
  // Phase 9d: forgot password by email.
  ['forgot password: works while email is off', 'src/password-reset/password-reset.service.ts', '    if (!this.emailEnabled) throw new NotFoundException(`Password recovery by email is off on this server. ${NO_EMAIL_RECOVERY}`);\n', '', ['test/password-reset.e2e.test.ts']],
  ['forgot password: no limit per address', 'src/password-reset/password-reset.service.ts', "    this.limiter.consume(`forgot-ip:${ipBucket(ip)}`, FORGOT_PER_IP, this.windowMs, 'Too many requests. Try again later.');\n", '', ['test/password-reset.e2e.test.ts']],
  ['forgot password: no limit per email', 'src/password-reset/password-reset.service.ts', "      this.limiter.consume(`forgot-email:${normalizeEmail(email)}`, FORGOT_PER_EMAIL, this.windowMs, '');\n", '', ['test/password-reset.e2e.test.ts']],
  ['forgot password: the email limit gives itself away', 'src/password-reset/password-reset.service.ts', '      send = false;\n', "      throw new NotFoundException('No more emails for this account.');\n", ['test/password-reset.e2e.test.ts']],
  ['forgot password: deactivated accounts get emails', 'src/password-reset/password-reset.service.ts', '    if (user?.isActive) await this.queues.addPasswordResetEmail(user.id);', '    if (user) await this.queues.addPasswordResetEmail(user.id);', ['test/password-reset.e2e.test.ts']],
  ['test email open to everyone', 'src/password-reset/password-reset.controller.ts', "  @Post('users/test-email')\n  @PlatformOwner()", "  @Post('users/test-email')", ['test/password-reset.e2e.test.ts']],
  // Phase 9e: the platform owner's recovery script.
  ['owner script: a non-owner account by email', 'src/scripts/owner-password.ts', "  if (!user.isPlatformOwner) throw new OwnerPasswordRefused(`${email} is not the platform owner's account.`);", '', ['test/owner-password.e2e.test.ts']],
  ['owner script: sign-ins survive', 'src/scripts/owner-password.ts', "    const sessions = await tx.session.updateMany({\n      where: { userId: ownerId, revokedAt: null },", "    const sessions = await tx.session.updateMany({\n      where: { userId: ownerId, revokedAt: new Date(0) },", ['test/owner-password.e2e.test.ts']],
  ['projects: LEAD_SIGNUP not enforced', 'src/projects/projects.service.ts', 'if (!this.canCreateProjects(user)) {', 'if (false) {', projects],
  ['forms routes open to field workers', 'src/forms/forms.controller.ts', "@ProjectRoles('OWNER')\nexport class FormsController", "@ProjectRoles('OWNER', 'COLLECTOR')\nexport class FormsController", isolation],
  ['CSV export open to field workers', 'src/submissions/submissions.controller.ts', "  @ProjectRoles('OWNER')\n  async exportCsv(", '  async exportCsv(', isolation],
  ['account routes open to everyone', 'src/users/users.controller.ts', '@PlatformOwner()\nexport class UsersController', 'export class UsersController', ['test/users.e2e.test.ts']],
  // From the independent review (test/review-fixes.e2e.test.ts):
  ['account change without the owner re-check', 'src/users/users.service.ts',
    '    return this.ownerTransaction(actorId, async (tx) => {\n      await findOrThrow(tx, id);\n      const user = await tx.user.update({\n        where: { id },\n        data: { name: input.name },',
    '    return this.prisma.$transaction(async (tx) => {\n      await findOrThrow(tx, id);\n      const user = await tx.user.update({\n        where: { id },\n        data: { name: input.name },', ['test/review-fixes.e2e.test.ts']],
  // Phase 9g: the platform owner never gets, sets or uses anyone else's password or reset link.
  ['send reset email: works while email is off', 'src/password-reset/password-reset.service.ts', "    if (!this.emailEnabled) {\n      throw new ConflictException('Password recovery by email is off on this server (no SMTP_ settings), so no reset email can be sent.');\n    }\n", '', ['test/password-reset.e2e.test.ts']],
  ['send reset email: not recorded', 'src/password-reset/password-reset.service.ts', "      await tx.passwordResetAudit.create({ data: { event: 'LINK_CREATED', method: 'OWNER_EMAIL', actorId, targetId } });\n", '', ['test/password-reset.e2e.test.ts']],
  ['send reset email: no per-account limit', 'src/password-reset/password-reset.service.ts', "    this.limiter.consume(`owner-email-target:${targetId}`, OWNER_EMAILS_PER_TARGET, this.windowMs, message);\n", '', ['test/password-reset.e2e.test.ts']],
  ['send reset email: without the owner re-check', 'src/password-reset/password-reset.service.ts', "      if (!actor?.isActive || !actor.isPlatformOwner) throw new ForbiddenException('You are no longer an active platform owner.');\n      const target = await tx.user.findUnique({ where: { id: targetId }, select: { isActive: true } });\n      if (!target) throw new NotFoundException(`User ${targetId} not found.`);\n      if (targetId === actorId) {", "      const target = await tx.user.findUnique({ where: { id: targetId }, select: { isActive: true } });\n      if (!target) throw new NotFoundException(`User ${targetId} not found.`);\n      if (targetId === actorId) {", ['test/password-reset.e2e.test.ts']],
  ['send reset email: for yourself', 'src/password-reset/password-reset.service.ts', "      if (targetId === actorId) {\n        throw new BadRequestException('For your own password", "      if (false) {\n        throw new BadRequestException('For your own password", ['test/password-reset.e2e.test.ts']],
  ['old owner links still usable', 'src/password-reset/password-reset.service.ts', 'where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() }, user: { isActive: true }, method: { notIn: [...RETIRED_METHODS] } },', 'where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() }, user: { isActive: true } },', ['test/password-reset.e2e.test.ts']],
  ['old owner links still pass the check', 'src/password-reset/password-reset.service.ts', '    if ((RETIRED_METHODS as readonly string[]).includes(found.method)) return { valid: false };\n', '', ['test/password-reset.e2e.test.ts']],
  ['owner sees project names in reset records', 'src/password-reset/password-reset.controller.ts', "return this.resets.auditFor(id.toLowerCase(), 'platform-owner');", 'return this.resets.auditFor(id.toLowerCase());', [...isolation, 'test/password-reset.e2e.test.ts']],
  // From the Phase 9g review:
  ['owner view names the research lead', 'src/password-reset/password-reset.service.ts', "      actor: view === 'platform-owner' && row.method === 'LEAD_LINK' ? null : row.actor,", '      actor: row.actor,', [...isolation, 'test/password-reset.e2e.test.ts']],
  ['lead link without maker or project accepted', 'src/password-reset/password-reset.service.ts', "      if (live && pending.method === 'LEAD_LINK') {\n        // Without its maker or project the rule can't be checked: refuse (fails closed).\n        if (!pending.createdById || !pending.projectId) throw new ForbiddenException(LEAD_LINK_NO_LONGER_VALID);\n", "      if (live && pending.method === 'LEAD_LINK' && pending.createdById && pending.projectId) {\n", ['test/password-reset.e2e.test.ts']],
  ['owner script: any platform owner by email', 'src/scripts/owner-password.ts', "  if (email !== ownerEmail) {\n", "  if (false) {\n", ['test/owner-password.e2e.test.ts']],
  ['owner script: id of another platform owner', 'src/scripts/owner-password.ts', "    if (owner.email !== ownerEmail) throw new OwnerPasswordRefused('That account is not the one in PLATFORM_OWNER_EMAIL.');\n", '', ['test/owner-password.e2e.test.ts']],
  ['owner script: works without PLATFORM_OWNER_EMAIL', 'src/scripts/owner-password.ts', "  if (!ownerEmail) throw new OwnerPasswordRefused(NOT_CONFIGURED);\n  const parsed", "  const parsed", ['test/owner-password.e2e.test.ts']],
  ['removal keeps the join code (the person can rejoin)', 'src/projects/projects.service.ts', 'if (!project.joinCode || userId === membership.userId) return { joinCodeReplaced: false };', 'return { joinCodeReplaced: false };', ['test/review-fixes.e2e.test.ts']],
  ['deactivated leads count as leads', 'src/projects/projects.service.ts', ", user: { isActive: true } },", ' },', ['test/review-fixes.e2e.test.ts']],
  ['the first account becomes platform owner despite PLATFORM_OWNER_EMAIL', 'src/auth/auth.service.ts', '      const owner = this.platformOwnerEmail\n', '      const owner = false && this.platformOwnerEmail\n', ['test/review-fixes.e2e.test.ts']],
  // Phase 6: participants, interviews and recordings (test/participants.e2e.test.ts).
  ...[
    ['participants: field workers see everyone\'s', 'src/participants/participants.service.ts', "  ...(m.role === 'COLLECTOR' ? { createdById: m.userId } : {}),", ''],
    ['participants: not limited to the project', 'src/participants/participants.service.ts', '  projectId: m.projectId,\n  // Field workers', '  // Field workers'],
    ['recordings: audio not limited to the project', 'src/participants/participants.service.ts', '          participant: { projectId: membership.projectId },\n', ''],
    ['recordings: field workers can play anyone\'s', 'src/participants/participants.service.ts', "          ...(membership.role === 'COLLECTOR' ? { interviewerId: membership.userId } : {}),\n        },\n      },\n    });\n    if (!recording) throw new NotFoundException('Recording not found.');", "        },\n      },\n    });\n    if (!recording) throw new NotFoundException('Recording not found.');"],
    ['recordings: anyone may upload the file', 'src/participants/participants.service.ts', 'where: { id, interview: { interviewerId: userId, participant: { project: { members: { some: { userId } } } } } },', 'where: { id },'],
    ['interviews: another project\'s participant accepted', 'src/participants/participants.service.ts', '      participant.projectId === version.form.projectId &&\n      (participant.createdById === userId', '      (participant.createdById === userId'],
    ['interviews: another field worker\'s participant accepted', 'src/participants/participants.service.ts', "      (participant.createdById === userId || roles.get(participant.projectId) === 'OWNER');", '      true;'],
    ['interviews: recordings without recording consent', 'src/participants/participants.service.ts', 'if (item.recordings.length > 0 && !participant.recordingConsent) {', 'if (false) {'],
    ['participants: any prefix accepted', 'src/participants/participants.service.ts', 'if (!membership.participantPrefix || code?.prefix !== membership.participantPrefix) {', 'if (false) {'],
    ['surveys: another field worker\'s participant accepted', 'src/sync/sync.service.ts', '          (participant.createdById === enumeratorId || leads.has(participant.projectId));', '          true;'],
    ['interview guides: closed questions allowed', 'src/forms/forms.service.ts', "      if (check.success && form.kind === 'INTERVIEW_GUIDE') {", '      if (false) {'],
    ['recording zips: not limited to the project', 'src/participants/participants.service.ts', "        id,\n        ...notVoided,\n        participant: { projectId: membership.projectId },\n        ...(membership.role === 'COLLECTOR' ? { interviewerId: membership.userId } : {}),\n      },\n      include: {\n        participant: { select: { id: true, code: true } },", "        id,\n        ...notVoided,\n        ...(membership.role === 'COLLECTOR' ? { interviewerId: membership.userId } : {}),\n      },\n      include: {\n        participant: { select: { id: true, code: true } },"],
    ['transcripts: not limited to the project', 'src/participants/participants.service.ts', "      id,\n      ...notVoided,\n      participant: { projectId: membership.projectId },\n      ...(membership.role === 'COLLECTOR' ? { interviewerId: membership.userId } : {}),\n    };", "      id,\n      ...notVoided,\n      ...(membership.role === 'COLLECTOR' ? { interviewerId: membership.userId } : {}),\n    };"],
    ['transcripts: field workers can edit anyone\'s', 'src/participants/participants.service.ts', "      participant: { projectId: membership.projectId },\n      ...(membership.role === 'COLLECTOR' ? { interviewerId: membership.userId } : {}),\n    };", "      participant: { projectId: membership.projectId },\n    };"],
    ['transcripts: a save from an old version overwrites a newer one', 'src/participants/participants.service.ts', 'where: { interviewId, updatedAt: base },\n        data: { text,', 'where: { interviewId },\n        data: { text,'],
    ['recording zips: field workers can download anyone\'s', 'src/participants/participants.service.ts', "        participant: { projectId: membership.projectId },\n        ...(membership.role === 'COLLECTOR' ? { interviewerId: membership.userId } : {}),\n      },\n      include: {\n        participant: { select: { id: true, code: true } },", "        participant: { projectId: membership.projectId },\n      },\n      include: {\n        participant: { select: { id: true, code: true } },"],
  ].map(([name, file, find, replace]) => [name, file, find, replace, ['test/participants.e2e.test.ts']]),
  // Phase 10: the AI switches (API and worker), and changing your email address.
  ["AI: analysis started without checking the switches", "src/analyses/analyses.service.ts", "        await this.ai.assertSwitchedOn(tx, projectId);\n", "", ["test/ai-switches.e2e.test.ts"]],
  ["AI: analysis started beyond the daily limit", "src/analyses/analyses.service.ts", "        await this.ai.assertWithinDailyLimit(tx, projectId);\n", "", ["test/ai-switches.e2e.test.ts"]],
  ["AI: daily limit counted without locking the project", "src/analyses/analyses.service.ts", "        await lockProject(tx, projectId);\n", "", ["test/ai-switches.e2e.test.ts"]],
  ["AI: platform switch open to everyone", "src/ai/ai.controller.ts", "  @Patch('admin/ai')\n  @PlatformOwner()\n", "  @Patch('admin/ai')\n", ["test/ai-switches.e2e.test.ts"]],
  ["AI: platform status shown to everyone", "src/ai/ai.controller.ts", "  @Get('admin/ai')\n  @PlatformOwner()\n", "  @Get('admin/ai')\n", ["test/ai-switches.e2e.test.ts"]],
  ["AI: field workers can turn it on for the project", "src/ai/ai.controller.ts", "  @Put('projects/:projectId/ai')\n  @ProjectRoles('OWNER')\n", "  @Put('projects/:projectId/ai')\n  @ProjectRoles('OWNER', 'COLLECTOR')\n", ["test/ai-switches.e2e.test.ts"]],
  ["AI: platform switch turned on without a key", "src/ai/ai.service.ts", "if (input.enabled && !this.config.keyConfigured) {", "if (false) {", ["test/ai-switches.e2e.test.ts"]],
  ["AI: project turned on while the server is off", "src/ai/ai.service.ts", "      if (block) throw new ConflictException(this.message(block, before.dailyLimit));\n", "", ["test/ai-switches.e2e.test.ts"]],
  ["AI: another service confirmed than the one used", "src/ai/ai.service.ts", "if (input.provider !== this.config.provider) {", "if (false) {", ["test/ai-switches.e2e.test.ts"]],
  ["AI: acting lead not re-checked under the lock", "src/ai/ai.service.ts", "      if (actor?.role !== 'OWNER') throw new ForbiddenException('You are no longer a research lead of this project.');\n", "", ["test/ai-switches.e2e.test.ts"]],
  ["AI: daily limit counts every project together", "src/ai/ai.service.ts", "      where: {\n        projectId,\n        createdAt:", "      where: {\n        createdAt:", ["test/ai-switches.e2e.test.ts"]],
  ["AI: switches ignore the project", "../../packages/shared/dist/ai.js", "    if (switches.projectProvider === null)\n        return 'project_off';\n", "", ["test/ai-switches.e2e.test.ts"]],
  ["AI: switches ignore which service was confirmed", "../../packages/shared/dist/ai.js", "    if (switches.projectProvider !== config.provider)\n        return 'provider_changed';\n", "", ["test/ai-switches.e2e.test.ts"]],
  ["AI: project record not limited to the project", "src/ai/ai.service.ts", "      where: { projectId },\n      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],", "      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],", ["test/ai-switches.e2e.test.ts"]],
  ["AI worker: switches not checked before starting", "../worker/src/jobs/theme-analysis.ts", "      if (refused) {", "      if (false) {", ["../worker/test/theme-analysis.test.ts"]],
  ["AI worker: switches not checked right before sending", "../worker/src/jobs/theme-analysis.ts", "        if (refusedNow) throw new UnrecoverableError(refusedNow);\n", "", ["../worker/test/theme-analysis.test.ts"]],
  ["email change asked without the current password", "src/email-change/email-change.service.ts", "    const passwordHash = await this.checkPassword(user.id, input.currentPassword);\n", "    const passwordHash = (await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } })).passwordHash;\n", ["test/email-change.e2e.test.ts"]],
  ["email change confirmed without the password", "src/email-change/email-change.service.ts", "    const passwordHash = await this.checkPassword(change.userId, input.currentPassword);\n", "    const passwordHash = (await this.prisma.user.findUniqueOrThrow({ where: { id: change.userId } })).passwordHash;\n", ["test/email-change.e2e.test.ts"]],
  ["email change: password guesses not limited", "src/email-change/email-change.service.ts", "    this.limiter.consume(key, this.failuresPerUser, this.windowMs, 'Too many wrong passwords. Try again later.');\n", "", ["test/email-change.e2e.test.ts"]],
  ["email change: requests per account not limited", "src/email-change/email-change.service.ts", "    this.limiter.consume(`email-change-user:${user.id}`, REQUESTS_PER_USER, DAY_MS, tooMany);\n", "", ["test/email-change.e2e.test.ts"]],
  ["email change: links per address not limited", "src/email-change/email-change.service.ts", "    this.limiter.consume(`email-change-address:${input.newEmail}`, REQUESTS_PER_ADDRESS, DAY_MS, tooMany);\n", "", ["test/email-change.e2e.test.ts"]],
  ["email change offered while email is off", "src/email-change/email-change.service.ts", "    if (!this.emailEnabled) throw new ConflictException(EMAIL_OFF);\n    const passwordHash", "    const passwordHash", ["test/email-change.e2e.test.ts"]],
  ["email change confirmed while email is off", "src/email-change/email-change.service.ts", "    if (!this.emailEnabled) throw new ConflictException(EMAIL_OFF);\n    const change", "    const change", ["test/email-change.e2e.test.ts"]],
  ["email change straight after a lead's reset link", "src/email-change/email-change.service.ts", "      if (leadReset) {", "      if (false) {", ["test/email-change.e2e.test.ts"]],
  ["email change survives a deactivation", "src/users/users.service.ts", "      await tx.emailChange.deleteMany({ where: { userId: id, usedAt: null } });\n", "", ["test/email-change.e2e.test.ts"]],
  ["AI: the record can be flooded", "src/ai/ai.service.ts", "      this.limiter.consume(`ai-turn-on:${projectId}`, TURN_ONS_PER_PROJECT, DAY_MS, 'AI themes were turned on too often today. Try again tomorrow.');\n", "", ["test/ai-switches.e2e.test.ts"]],
  ["reset email read before the account lock (an address left behind gets the link)", "../worker/src/jobs/email.ts", " WHERE \"id\" = ${userId}::uuid FOR UPDATE`", " WHERE \"id\" = ${userId}::uuid`", ["../worker/test/email.test.ts"]],
  ["email change: link sent without the notice", "../worker/src/jobs/email.ts", "          await mailer.send({ to: change.oldEmail, ...emailChangeNoticeEmail() });\n", "", ["../worker/test/email-change.test.ts"]],
  ["email change keeps the other sign-ins", "src/email-change/email-change.service.ts", "await this.sessions.revokeOthersForUser(change.userId, change.sessionId, 'email_changed', tx)", "0", ["test/email-change.e2e.test.ts"]],
  ["email change: link works more than once", "src/email-change/email-change.service.ts", "        if (claimed.count !== 1) throw new BadRequestException(LINK_GONE);\n", "", ["test/email-change.e2e.test.ts"]],
  ["email change: expired or used links accepted", "src/email-change/email-change.service.ts", "where: { tokenHash: hashToken(token), usedAt: null, expiresAt: { gt: new Date() }, user: { isActive: true } },", "where: { tokenHash: hashToken(token), user: { isActive: true } },", ["test/email-change.e2e.test.ts"]],
  ["email change: old reset links keep working", "src/email-change/email-change.service.ts", "        await tx.passwordResetToken.deleteMany({ where: { userId: change.userId, usedAt: null } });\n        // Every", "        // Every", ["test/email-change.e2e.test.ts"]],
  ["email change: an older link keeps working", "src/email-change/email-change.service.ts", "      await tx.emailChange.deleteMany({ where: { userId: user.id, usedAt: null } });\n      return", "      return", ["test/email-change.e2e.test.ts"]],
  ["email change survives a new password", "src/me/me.service.ts", "      await tx.emailChange.deleteMany({ where: { userId: user.id, usedAt: null } });\n", "", ["test/email-change.e2e.test.ts"]],
  ["email change survives a password reset", "src/password-reset/password-reset.service.ts", "      await tx.emailChange.deleteMany({ where: { userId: link.userId, usedAt: null } });\n", "", ["test/email-change.e2e.test.ts"]],
  ["undo: link works more than once or after a lock", "src/email-change/email-change.service.ts", "        if (claimed.count !== 1) throw new BadRequestException(UNDO_LINK_GONE);\n", "",["test/email-change.e2e.test.ts"]],
  ["undo: too old, locked or used links accepted", "src/email-change/undo-window.ts", "({ usedAt: { not: null }, lockedAt: null, undoneAt: null, undoExpiresAt: { gt: now } })", "({ usedAt: { not: null }, undoneAt: null, undoExpiresAt: { gt: new Date(now.getTime() - 86_400_000) } })",["test/email-change.e2e.test.ts"]],
  ["undo keeps the sign-ins", "src/email-change/email-change.service.ts", "        await this.sessions.revokeAllForUser(change.userId, 'email_change_undone', tx);\n", "",["test/email-change.e2e.test.ts"]],
  ["undo keeps the password", "src/email-change/email-change.service.ts", "data: { email: change.oldEmail, passwordHash: nobodyKnows, mustResetByEmail: true },", "data: { email: change.oldEmail, mustResetByEmail: true },",["test/email-change.e2e.test.ts"]],
  ["undo keeps reset links made before", "src/email-change/email-change.service.ts", "        await tx.passwordResetToken.deleteMany({ where: { userId: change.userId, usedAt: null } });\n        // A thief", "        // A thief",["test/email-change.e2e.test.ts"]],
  ["undo: a research lead's link sets a password afterwards", "src/password-reset/password-reset.service.ts", "    if (member.user.mustResetByEmail) throw new ForbiddenException(ONLY_BY_EMAIL);\n", "",["test/email-change.e2e.test.ts"]],
  ["undo is not in the history", "src/email-change/email-change.service.ts", "        await tx.emailChangeRecord.create({ data: { userId: change.userId, event: 'UNDONE' } });\n", "",["test/email-change.e2e.test.ts"]],
  ["undo attempts not limited", "src/email-change/email-change.service.ts", "    this.limiter.consume(`email-undo-use-ip:${ipBucket(ip)}`, USES_PER_IP, this.windowMs, 'Too many attempts. Try again later.');\n", "",["test/email-change.e2e.test.ts"]],
  ["undo link checks not limited", "src/email-change/email-change.service.ts", "    this.limiter.consume(`email-undo-check-ip:${ipBucket(ip)}`, CHECKS_PER_IP, this.windowMs, 'Too many attempts. Try again later.');\n", "",["test/email-change.e2e.test.ts"]],
  ["lock attempts not limited", "src/email-change/email-change.service.ts", "    this.limiter.consume(`email-change-lock-ip:${ipBucket(ip)}`, USES_PER_IP, this.windowMs, 'Too many attempts. Try again later.');\n", "",["test/email-change.e2e.test.ts"]],
  ["a second change can outrun the undo", "src/email-change/email-change.service.ts", "        throw new ConflictException(STILL_UNDOABLE);\n", "",["test/email-change.e2e.test.ts"]],
  ["the previous address can be taken by signing up", "src/auth/auth.service.ts", "      if (await isAddressKept(tx, created.email)) throw new ConflictException(EMAIL_IN_USE);\n", "",["test/email-change.e2e.test.ts"]],
  ["the previous address can be taken by another change", "src/email-change/email-change.service.ts", "        if (await isAddressKept(tx, change.newEmail)) throw new ConflictException(TAKEN);\n", "",["test/email-change.e2e.test.ts"]],
  ["locking reaches someone else's change", "src/email-change/email-change.service.ts", "this.lock(userId, { userId })", "this.lock(userId, {} as never)",["test/email-change.e2e.test.ts"]],
  ["the address changes although the old one cannot be told", "src/email-change/email-change.service.ts", "          throw new ServiceUnavailableException('Your address was not changed", "          if (false) throw new ServiceUnavailableException('Your address was not changed",["test/email-change.e2e.test.ts"]],
  ["undo link made before the change is final", "../worker/src/jobs/email.ts", "(SELECT \"userId\" FROM \"EmailChange\" WHERE \"id\" = ${changeId}::uuid) FOR UPDATE`", "(SELECT \"userId\" FROM \"EmailChange\" WHERE \"id\" = ${changeId}::uuid)`",["../worker/test/email-change.test.ts"]],
  ["a locked change still gets an undo link", "../worker/src/jobs/email.ts", "const undoable = !change.lockedAt && ", "const undoable = ",["../worker/test/email-change.test.ts"]],
  ["a deactivated account's change can be locked", "src/email-change/email-change.service.ts", "      if (!user?.isActive) return null;\n      const change = await tx", "      const change = await tx",["test/email-change.e2e.test.ts"]],
  ["a change can be locked in the first 24 hours", "src/email-change/email-change.service.ts", "      if (!change.undoEmailSentAt || emailLockFrom(change.undoEmailSentAt) > new Date()) throw new ConflictException(TOO_EARLY_TO_LOCK);\n", "",["test/email-change.e2e.test.ts"]],
  ["an undo email whose link was replaced counts as sent", "../worker/src/jobs/email.ts", "where: { id: changeId, ...link }", "where: { id: changeId }",["../worker/test/email-change.test.ts"]],
  ["a change can be locked before the undo link was sent", "src/email-change/email-change.service.ts", "if (!change.undoEmailSentAt || emailLockFrom(", "if (change.undoEmailSentAt && emailLockFrom(",["test/email-change.e2e.test.ts"]],
  ["the lock token survives a deactivation", "src/users/users.service.ts", "      await tx.emailChange.updateMany({ where: { userId: id }, data: { lockTokenHash: null } });\n", "",["test/email-change.e2e.test.ts"]],
  ["undo keeps links made by a thief in a lead's account", "src/email-change/email-change.service.ts", "        await tx.passwordResetToken.deleteMany({ where: { createdById: change.userId, usedAt: null } });\n", "",["test/email-change.e2e.test.ts"]],
  ["the previous address is not told about a lock", "src/email-change/email-change.service.ts", ".addEmailChange(changeId, 'locked')", ".addEmailChange(changeId, 'undone')",["test/email-change.e2e.test.ts"]],
  ["a repeated job switches off the undo link already sent", "../worker/src/jobs/email.ts", " || change.undoEmailSentAt) return null;", ") return null;",["../worker/test/email-change.test.ts"]],
  // Phase 11: audio uploads.
  ['recordings: a changed file is accepted', 'src/participants/participants.service.ts', "if (size !== recording.byteSize || hash.digest('hex') !== recording.sha256) {", 'if (size !== recording.byteSize) {', ['test/participants.e2e.test.ts']],
  ['recordings: no limit on uploads at the same time', 'src/participants/participants.service.ts', '.length >= MAX_UPLOADS_AT_ONCE) {', '.length < 0) {', ['test/participants.e2e.test.ts']],
  ['recordings: a hanging upload is not replaced by the next try', 'src/participants/participants.service.ts', '    this.uploads.get(id)?.stop.abort();\n', '', ['test/participants.e2e.test.ts']],
  ['recordings: cleaning up removes files that are still arriving', 'src/participants/participants.service.ts', 'if (!info || now - info.mtimeMs < ABANDONED_AFTER_MS) continue;', 'if (!info) continue;', ['test/participants.e2e.test.ts']],
  ['slow requests: everything may take an hour', 'src/slow-requests.ts', '    if (!isAudioUpload(req)) cutOffAfter(usualLimitMs);\n', '', ['test/slow-requests.e2e.test.ts']],
  ['slow requests: a refused upload keeps its connection', 'src/slow-requests.ts', '      if (!req.complete) cutOffAfter(afterAnswerMs);\n', '', ['test/slow-requests.e2e.test.ts']],
  ['migration: a deactivated admin can become platform owner', '../../packages/db/prisma/migrations/20261124180000_projects/migration.sql', 'ORDER BY u."isActive" DESC, u."createdAt", u."id"', 'ORDER BY u."createdAt", u."id"', ['test/projects-migration.e2e.test.ts']],
  // Phase 11b: voiding and erasing surveys and interviews.
  ['removal: field workers may void and erase', 'src/removal/removal.controller.ts',
    "@ProjectRoles('OWNER')\nexport class RemovalController", "@ProjectRoles('OWNER', 'COLLECTOR')\nexport class RemovalController", [...isolation, ...removal]],
  ['removal: survey not looked up in the project', 'src/removal/removal.service.ts', ' AND f."projectId" = ${projectId}::uuid', '', [...isolation, ...removal]],
  ['removal: interview not looked up in the project', 'src/removal/removal.service.ts', ' AND p."projectId" = ${projectId}::uuid', '', [...isolation, ...removal]],
  ['erase: password not checked', 'src/removal/removal.service.ts',
    "    if (!(await this.passwords.verify(user.passwordHash, input.password))) throw fieldProblem('password', 'That is not your password.');\n", '', removal],
  ['erase: participant code not checked', 'src/removal/removal.service.ts', 'if (!confirmCodeMatches(input.confirmCode, expected)) {', 'if (false) {', removal],
  ['erase: not rate limited', 'src/removal/removal.service.ts',
    "    this.limiter.consume(`erase-user:${userId}`, ERASES_PER_HOUR, HOUR_MS, 'Too many erase attempts. Try again later.');\n", '', removal],
  ['erase: audio files left on disk', 'src/removal/removal.service.ts', '    if (files.length > 0) await this.deleteFiles(files);\n', '', removal],
  ['erase: no tombstone left', 'src/removal/removal.service.ts',
    '      await tx.erasedItem.create({ data: { projectId, kind, itemId: id, collectorId: item.collectorId, erasedById: userId } });\n', '', removal],
  ['sync: an erased survey is not answered "erased"', 'src/sync/sync.service.ts', '      if (erased.has(item.id)) {', '      if (false) {', removal],
  ['sync: an erased interview is not answered "erased"', 'src/participants/participants.service.ts', '    if (erased) {\n      return reject(', '    if (false) {\n      return reject(', removal],
  ['void: participant page shows voided surveys', 'src/participants/participants.service.ts',
    'where: { ...notVoided, ...(mine ? { enumeratorId: membership.userId } : {}) },', 'where: { ...(mine ? { enumeratorId: membership.userId } : {}) },', removal],
  ['void: a voided survey can still be opened', 'src/submissions/submissions.service.ts',
    '    ...notVoided,\n    formVersion: { form: { projectId: membership.projectId } },', '    formVersion: { form: { projectId: membership.projectId } },', removal],
  ['void: field workers see the voided list', 'src/participants/participants.service.ts',
    "const voided = membership.role === 'OWNER' ? await this.voidedOf(p.id) : [];", 'const voided = await this.voidedOf(p.id);', removal],
  ["void: a voided interview's audio still plays", 'src/participants/participants.service.ts',
    '        interview: {\n          ...notVoided,\n          participant: { projectId: membership.projectId },', '        interview: {\n          participant: { projectId: membership.projectId },', removal],
  ['sync/removed: erased items of others listed', 'src/removal/removal.service.ts',
    'where: { collectorId: userId, erasedAt: { gte: since } },', 'where: { erasedAt: { gte: since } },', removal],
  // After the independent security review of Phase 11b.
  ['removal: a lead made a field worker meanwhile can still change data', 'src/removal/removal.service.ts',
    "    if (member.role !== 'OWNER') throw new ForbiddenException('Only research leads of this project can do this.');\n", '', removal],
  ['sync: an erased survey id answered "erased" to another project', 'src/sync/sync.service.ts', 'erased.get(item.id) === version.form.projectId ?', 'true ?', removal],
  ['sync: an erased interview id answered "erased" to another project', 'src/participants/participants.service.ts',
    '        erased.projectId === version.form.projectId\n', '        true\n', removal],
  ['sync: a recording id waiting for deletion can be used again', 'src/participants/participants.service.ts', '      if (waiting) return reject(', '      if (false) return reject(', removal],
  ['migration: a survey deleted without a tombstone', '../../packages/db/prisma/migrations/20261221120000_void_and_erase/migration.sql',
    `       AND EXISTS (SELECT 1 FROM "ErasedItem" WHERE "kind" = 'SURVEY' AND "itemId" = OLD."id") THEN`, '       THEN', removal],
  ['migration: recordings deleted without a tombstone', '../../packages/db/prisma/migrations/20261221120000_void_and_erase/migration.sql',
    `       AND EXISTS (SELECT 1 FROM "ErasedItem" WHERE "kind" = 'INTERVIEW' AND "itemId" = OLD."interviewId") THEN`, '       THEN', removal],
  ['migration: a void can be rewritten', '../../packages/db/prisma/migrations/20261221120000_void_and_erase/migration.sql',
    `    RAISE EXCEPTION 'Submission % is append-only (%): only voiding or restoring it is allowed', OLD."id", TG_OP;`,
    `    IF (to_jsonb(NEW) - ARRAY['voidedAt', 'voidedById', 'voidReason']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['voidedAt', 'voidedById', 'voidReason']) THEN RAISE EXCEPTION 'Submission % is append-only (%): only voiding or restoring it is allowed', OLD."id", TG_OP; END IF;`, removal],
  ['migration: the record can be truncated', '../../packages/db/prisma/migrations/20261221120000_void_and_erase/migration.sql',
    'BEFORE TRUNCATE ON "RemovalRecord"', 'BEFORE UPDATE ON "RemovalRecord"', removal],
  ['migration: a recording id waiting for deletion can be used again', '../../packages/db/prisma/migrations/20261221120000_void_and_erase/migration.sql',
    `  IF EXISTS (SELECT 1 FROM "FileToDelete" WHERE "name" = NEW."id"::text) THEN`, '  IF false THEN', removal],
  ['migration: an erased survey id blocks an interview with the same id', '../../packages/db/prisma/migrations/20261221120000_void_and_erase/migration.sql',
    `               AND "kind" = CASE TG_TABLE_NAME WHEN 'Submission' THEN 'SURVEY' ELSE 'INTERVIEW' END::"CollectedKind") THEN`, '               ) THEN', removal],
  ['worker: an erase recorded around the snapshot keeps its quotes', '../worker/src/jobs/theme-analysis.ts',
    "since.some((r) => r.action === 'ERASED')", 'false', ['../worker/test/removal.test.ts']],
];

// --check: change nothing; confirm every check's original code is in place
// (e.g. after a run was interrupted while one was removed).
if (process.argv[2] === '--check') {
  const missing = mutations.filter(([, file, find]) => readFileSync(absolute(file), 'utf8').split(find).length - 1 !== 1);
  for (const [name] of missing) console.log(`NOT IN PLACE: ${name}`);
  console.log(`${mutations.length - missing.length}/${mutations.length} checks in place.`);
  process.exit(missing.length === 0 ? 0 : 1);
}

// A number runs one check; two numbers ("91 120") run that range, both ends included.
const from = process.argv[2] ? Number(process.argv[2]) : 0;
const to = process.argv[3] ? Number(process.argv[3]) : process.argv[2] ? from : mutations.length - 1;
const results = [];
for (const [index, [name, file, find, replace, tests]] of mutations.entries()) {
  if (index < from || index > to) continue;
  const path = absolute(file);
  const original = readFileSync(path, 'utf8');
  const count = original.split(find).length - 1;
  if (count !== 1) {
    results.push([name, `NOT APPLIED (text found ${count} times)`]);
    continue;
  }
  try {
    writeFileSync(path, original.replace(find, replace));
    // The worker's tests run in the worker's folder.
    const inWorker = tests[0].startsWith('../worker/');
    const cwd = inWorker ? resolve(apiDir, '../worker') : apiDir;
    const files = inWorker ? tests.map((t) => t.replace('../worker/', '')) : tests;
    const run = spawnSync('npx', ['vitest', 'run', ...files], { cwd, shell: true, encoding: 'utf8' });
    const output = (run.stdout + run.stderr).replace(/\x1b\[[0-9;]*m/g, '');
    const failed = /Tests\s+(\d+) failed/.exec(output)?.[1];
    results.push([name, run.status !== 0 && failed ? `caught (${failed} failing)` : 'NOT CAUGHT']);
  } finally {
    writeFileSync(path, original);
  }
  console.log(`${results.at(-1)[1].padEnd(22)} ${name}`);
}
const missed = results.filter(([, r]) => !r.startsWith('caught'));
console.log(`\n${results.length - missed.length}/${results.length} removed checks were caught by a test.`);
process.exit(missed.length === 0 ? 0 : 1);
