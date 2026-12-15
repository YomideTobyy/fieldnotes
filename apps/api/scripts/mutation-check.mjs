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
  ['projects: LEAD_SIGNUP not enforced', 'src/projects/projects.service.ts', 'if (!this.canCreateProjects(user)) {', 'if (false) {', projects],
  ['forms routes open to field workers', 'src/forms/forms.controller.ts', "@ProjectRoles('OWNER')\nexport class FormsController", "@ProjectRoles('OWNER', 'COLLECTOR')\nexport class FormsController", isolation],
  ['CSV export open to field workers', 'src/submissions/submissions.controller.ts', "  @ProjectRoles('OWNER')\n  async exportCsv(", '  async exportCsv(', isolation],
  ['account routes open to everyone', 'src/users/users.controller.ts', '@PlatformOwner()\nexport class UsersController', 'export class UsersController', ['test/users.e2e.test.ts']],
  // From the independent review (test/review-fixes.e2e.test.ts):
  ['password reset reaches into projects the platform owner does not lead', 'src/users/users.service.ts', '        if (elsewhere > 0) {', '        if (false) {', ['test/review-fixes.e2e.test.ts']],
  ['password reset without the owner re-check', 'src/users/users.service.ts',
    '    return this.ownerTransaction(actorId, async (tx) => {\n      await findOrThrow(tx, id);\n      if (id !== actorId) {',
    '    return this.prisma.$transaction(async (tx) => {\n      await findOrThrow(tx, id);\n      if (id !== actorId) {', ['test/review-fixes.e2e.test.ts']],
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
    ['recording zips: not limited to the project', 'src/participants/participants.service.ts', "        id,\n        participant: { projectId: membership.projectId },\n        ...(membership.role === 'COLLECTOR' ? { interviewerId: membership.userId } : {}),\n      },\n      include: {\n        participant: { select: { id: true, code: true } },", "        id,\n        ...(membership.role === 'COLLECTOR' ? { interviewerId: membership.userId } : {}),\n      },\n      include: {\n        participant: { select: { id: true, code: true } },"],
    ['transcripts: not limited to the project', 'src/participants/participants.service.ts', "      id,\n      participant: { projectId: membership.projectId },\n      ...(membership.role === 'COLLECTOR' ? { interviewerId: membership.userId } : {}),\n    };", "      id,\n      ...(membership.role === 'COLLECTOR' ? { interviewerId: membership.userId } : {}),\n    };"],
    ['transcripts: field workers can edit anyone\'s', 'src/participants/participants.service.ts', "      participant: { projectId: membership.projectId },\n      ...(membership.role === 'COLLECTOR' ? { interviewerId: membership.userId } : {}),\n    };", "      participant: { projectId: membership.projectId },\n    };"],
    ['transcripts: a save from an old version overwrites a newer one', 'src/participants/participants.service.ts', 'where: { interviewId, updatedAt: base },\n        data: { text,', 'where: { interviewId },\n        data: { text,'],
    ['recording zips: field workers can download anyone\'s', 'src/participants/participants.service.ts', "        participant: { projectId: membership.projectId },\n        ...(membership.role === 'COLLECTOR' ? { interviewerId: membership.userId } : {}),\n      },\n      include: {\n        participant: { select: { id: true, code: true } },", "        participant: { projectId: membership.projectId },\n      },\n      include: {\n        participant: { select: { id: true, code: true } },"],
  ].map(([name, file, find, replace]) => [name, file, find, replace, ['test/participants.e2e.test.ts']]),
  ['migration: a deactivated admin can become platform owner', '../../packages/db/prisma/migrations/20261124180000_projects/migration.sql', 'ORDER BY u."isActive" DESC, u."createdAt", u."id"', 'ORDER BY u."createdAt", u."id"', ['test/projects-migration.e2e.test.ts']],
];

// --check: change nothing; confirm every check's original code is in place
// (e.g. after a run was interrupted while one was removed).
if (process.argv[2] === '--check') {
  const missing = mutations.filter(([, file, find]) => readFileSync(absolute(file), 'utf8').split(find).length - 1 !== 1);
  for (const [name] of missing) console.log(`NOT IN PLACE: ${name}`);
  console.log(`${mutations.length - missing.length}/${mutations.length} checks in place.`);
  process.exit(missing.length === 0 ? 0 : 1);
}

const only = process.argv[2] ? Number(process.argv[2]) : null;
const results = [];
for (const [index, [name, file, find, replace, tests]] of mutations.entries()) {
  if (only !== null && index !== only) continue;
  const path = absolute(file);
  const original = readFileSync(path, 'utf8');
  const count = original.split(find).length - 1;
  if (count !== 1) {
    results.push([name, `NOT APPLIED (text found ${count} times)`]);
    continue;
  }
  try {
    writeFileSync(path, original.replace(find, replace));
    const run = spawnSync('npx', ['vitest', 'run', ...tests], { cwd: apiDir, shell: true, encoding: 'utf8' });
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
