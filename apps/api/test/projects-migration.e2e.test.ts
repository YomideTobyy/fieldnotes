import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  adminQuery,
  COPY_MARKER,
  dropDatabase,
  migrationsDir,
  newCopyName,
  runSql,
  schemaDrift,
  withDatabase,
} from '@fieldnotes/db/testing';
import { afterAll, describe, expect, inject, it } from 'vitest';

// The projects migration (Phase 5) on a database that holds data from before
// projects existed: everything must land in one default project, with
// nothing lost. Runs on its own throwaway database.

const PROJECTS_MIGRATION = '20261124180000_projects';

const template = new URL(inject('testDatabaseUrl'));
const created: string[] = [];

async function freshDatabase(): Promise<URL> {
  const name = newCopyName(template);
  await adminQuery(template, `CREATE DATABASE "${name}"`);
  await adminQuery(template, `COMMENT ON DATABASE "${name}" IS '${COPY_MARKER}'`);
  created.push(name);
  return withDatabase(template, name);
}

const migrations = readdirSync(migrationsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

async function apply(url: URL, names: string[]) {
  for (const name of names) {
    await runSql(url, readFileSync(join(migrationsDir, name, 'migration.sql'), 'utf8'));
  }
}

const before = migrations.filter((name) => name < PROJECTS_MIGRATION);

afterAll(async () => {
  for (const name of created) await dropDatabase(template, name);
});

describe('the projects migration', () => {
  it('moves everything into one default project, with nothing lost', async () => {
    expect(migrations).toContain(PROJECTS_MIGRATION);
    const url = await freshDatabase();
    await apply(url, before);

    // A server from before: three admins (the oldest since deactivated; the
    // next set it up), two enumerators (one deactivated), a published form with a submission, an export, an
    // analysis, a session, and the old single join code.
    await runSql(
      url,
      `
      INSERT INTO "User" ("id", "email", "passwordHash", "name", "role", "isActive", "createdAt") VALUES
        ('00000000-0000-7000-8000-000000000005', 'old.admin@example.com', 'h', 'Old Admin', 'ADMIN', false, '2025-06-01T00:00:00Z'),
        ('00000000-0000-7000-8000-000000000001', 'first.admin@example.com', 'h', 'First Admin', 'ADMIN', true, '2026-01-01T00:00:00Z'),
        ('00000000-0000-7000-8000-000000000002', 'second.admin@example.com', 'h', 'Second Admin', 'ADMIN', true, '2026-02-01T00:00:00Z'),
        ('00000000-0000-7000-8000-000000000003', 'worker@example.com', 'h', 'Worker', 'ENUMERATOR', true, '2026-03-01T00:00:00Z'),
        ('00000000-0000-7000-8000-000000000004', 'gone@example.com', 'h', 'Gone', 'ENUMERATOR', false, '2026-04-01T00:00:00Z');
      INSERT INTO "Form" ("id", "title", "createdById") VALUES
        ('00000000-0000-7000-8000-0000000000f1', 'Household survey', '00000000-0000-7000-8000-000000000001'),
        ('00000000-0000-7000-8000-0000000000f2', 'Draft only', '00000000-0000-7000-8000-000000000002');
      INSERT INTO "FormVersion" ("id", "formId", "version", "schemaJson", "publishedAt") VALUES
        ('00000000-0000-7000-8000-0000000000a1', '00000000-0000-7000-8000-0000000000f1', 1,
         '{"questions":[{"id":"notes","type":"short_text","label":"Notes","required":false}]}', '2026-05-01T00:00:00Z'),
        ('00000000-0000-7000-8000-0000000000a2', '00000000-0000-7000-8000-0000000000f2', 1, '{"questions":[]}', NULL);
      INSERT INTO "Submission" ("id", "formVersionId", "enumeratorId", "answersJson", "collectedAt") VALUES
        ('00000000-0000-7000-8000-0000000000b1', '00000000-0000-7000-8000-0000000000a1', '00000000-0000-7000-8000-000000000003',
         '{"notes":"kept exactly"}', '2026-06-01T00:00:00Z');
      INSERT INTO "Export" ("id", "formId", "requestedById", "fileName") VALUES
        ('00000000-0000-7000-8000-0000000000e1', '00000000-0000-7000-8000-0000000000f1', '00000000-0000-7000-8000-000000000001', 'household-survey-submissions.csv');
      INSERT INTO "Session" ("id", "userId") VALUES
        ('00000000-0000-7000-8000-0000000000c1', '00000000-0000-7000-8000-000000000003');
      INSERT INTO "JoinCode" ("id", "code", "createdById", "createdAt") VALUES
        (1, 'K7MPQ2XR', '00000000-0000-7000-8000-000000000001', '2026-07-01T00:00:00Z');
      `,
    );
    const answersBefore = await runSql(url, `SELECT "id", "answersJson" FROM "Submission" ORDER BY "id"`);

    await apply(url, [PROJECTS_MIGRATION]);

    const projects = await runSql<{ id: string; name: string; joinCode: string; joinCodeCreatedAt: Date }>(
      url,
      `SELECT "id", "name", "joinCode", "joinCodeCreatedAt" FROM "Project"`,
    );
    expect(projects).toHaveLength(1);
    const project = projects[0]!;
    expect(project).toMatchObject({ name: 'Default project', joinCode: 'K7MPQ2XR' });
    expect(project.joinCodeCreatedAt.toISOString()).toBe('2026-07-01T00:00:00.000Z');

    // Every account kept its access: admins lead, enumerators collect.
    const members = await runSql<{ email: string; role: string }>(
      url,
      `SELECT u."email", m."role" FROM "ProjectMember" m JOIN "User" u ON u."id" = m."userId"
       WHERE m."projectId" = '${project.id}' ORDER BY u."email"`,
    );
    expect(members).toEqual([
      { email: 'first.admin@example.com', role: 'OWNER' },
      { email: 'gone@example.com', role: 'COLLECTOR' },
      { email: 'old.admin@example.com', role: 'OWNER' },
      { email: 'second.admin@example.com', role: 'OWNER' },
      { email: 'worker@example.com', role: 'COLLECTOR' },
    ]);

    // Only the first ACTIVE admin runs the platform (not the deactivated older one).
    const owners = await runSql<{ email: string }>(url, `SELECT "email" FROM "User" WHERE "isPlatformOwner"`);
    expect(owners).toEqual([{ email: 'first.admin@example.com' }]);

    // Every form is in the project; everything else is untouched.
    const forms = await runSql<{ projectId: string }>(url, `SELECT "projectId" FROM "Form"`);
    expect(forms.map((f) => f.projectId)).toEqual([project.id, project.id]);
    const counts = await runSql<{ users: number; versions: number; submissions: number; exports: number; sessions: number }>(
      url,
      `SELECT (SELECT count(*)::int FROM "User") AS users, (SELECT count(*)::int FROM "FormVersion") AS versions,
              (SELECT count(*)::int FROM "Submission") AS submissions, (SELECT count(*)::int FROM "Export") AS exports,
              (SELECT count(*)::int FROM "Session") AS sessions`,
    );
    expect(counts[0]).toEqual({ users: 5, versions: 2, submissions: 1, exports: 1, sessions: 1 });
    expect(await runSql(url, `SELECT "id", "answersJson" FROM "Submission" ORDER BY "id"`)).toEqual(answersBefore);

    // The old global role and single code are gone.
    const gone = await runSql<{ n: number }>(
      url,
      `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'User' AND column_name = 'role'`,
    );
    expect(gone[0]!.n).toBe(0);
    const table = await runSql<{ t: string | null }>(url, `SELECT to_regclass('"JoinCode"')::text AS t`);
    expect(table[0]!.t).toBeNull();

    // With the later migrations too, the result is exactly what schema.prisma describes.
    await apply(url, migrations.filter((name) => name > PROJECTS_MIGRATION));
    expect(schemaDrift(url)).toBe('');
  });

  it('on a new, empty server it creates no project (the first account starts fresh)', async () => {
    const url = await freshDatabase();
    await apply(url, migrations);
    expect(await runSql(url, `SELECT * FROM "Project"`)).toEqual([]);
  });

  it('the analysis scopes migration (Phase 7) keeps existing analyses, giving each its project and target', async () => {
    const SCOPES = '20261126130000_analysis_scopes';
    expect(migrations).toContain(SCOPES);
    const url = await freshDatabase();
    await apply(url, migrations.filter((name) => name < SCOPES));
    await runSql(
      url,
      `
      INSERT INTO "User" ("id", "email", "passwordHash", "name") VALUES
        ('00000000-0000-7000-8000-000000000001', 'lead@example.com', 'h', 'Lead');
      INSERT INTO "Project" ("id", "name") VALUES ('00000000-0000-7000-8000-0000000000d1', 'Study');
      INSERT INTO "Form" ("id", "projectId", "title", "createdById") VALUES
        ('00000000-0000-7000-8000-0000000000f1', '00000000-0000-7000-8000-0000000000d1', 'Survey', '00000000-0000-7000-8000-000000000001');
      INSERT INTO "Analysis" ("id", "formId", "questionId", "questionLabel", "requestedById") VALUES
        ('00000000-0000-7000-8000-0000000000a1', '00000000-0000-7000-8000-0000000000f1', 'notes', 'Notes', '00000000-0000-7000-8000-000000000001');
      `,
    );
    await apply(url, [SCOPES]);
    expect(await runSql(url, `SELECT "projectId", "scope"::text AS scope, "target", "status"::text AS status FROM "Analysis"`)).toEqual([
      {
        projectId: '00000000-0000-7000-8000-0000000000d1',
        scope: 'SURVEY_QUESTION',
        target: '00000000-0000-7000-8000-0000000000f1:notes',
        status: 'QUEUED',
      },
    ]);
  });

  it('the lead prefix migration (Phase 9) gives each research lead without a prefix a free one, and changes nothing else', async () => {
    const PREFIXES = '20261215090000_lead_participant_prefixes';
    expect(migrations).toContain(PREFIXES);
    const url = await freshDatabase();
    await apply(url, migrations.filter((name) => name < PREFIXES));
    await runSql(
      url,
      `
      INSERT INTO "User" ("id", "email", "passwordHash", "name") VALUES
        ('00000000-0000-7000-8000-000000000001', 'a@example.com', 'h', 'A'),
        ('00000000-0000-7000-8000-000000000002', 'b@example.com', 'h', 'B'),
        ('00000000-0000-7000-8000-000000000003', 'c@example.com', 'h', 'C'),
        ('00000000-0000-7000-8000-000000000004', 'd@example.com', 'h', 'D');
      INSERT INTO "Project" ("id", "name") VALUES
        ('00000000-0000-7000-8000-0000000000d1', 'Water study'),
        ('00000000-0000-7000-8000-0000000000d2', '!!!');
      INSERT INTO "ProjectMember" ("projectId", "userId", "role", "participantPrefix", "createdAt") VALUES
        -- A field worker already uses WS: the first lead gets WS2, the second WS3.
        ('00000000-0000-7000-8000-0000000000d1', '00000000-0000-7000-8000-000000000003', 'COLLECTOR', 'WS', '2026-01-01'),
        ('00000000-0000-7000-8000-0000000000d1', '00000000-0000-7000-8000-000000000001', 'OWNER', NULL, '2026-01-02'),
        ('00000000-0000-7000-8000-0000000000d1', '00000000-0000-7000-8000-000000000002', 'OWNER', NULL, '2026-01-03'),
        -- A field worker without a prefix keeps none; a lead who has one keeps it.
        ('00000000-0000-7000-8000-0000000000d1', '00000000-0000-7000-8000-000000000004', 'COLLECTOR', NULL, '2026-01-04'),
        ('00000000-0000-7000-8000-0000000000d2', '00000000-0000-7000-8000-000000000001', 'OWNER', NULL, '2026-01-05'),
        ('00000000-0000-7000-8000-0000000000d2', '00000000-0000-7000-8000-000000000002', 'OWNER', 'TO', '2026-01-06');
      `,
    );
    await apply(url, [PREFIXES]);
    const rows = await runSql<{ projectId: string; userId: string; participantPrefix: string | null }>(
      url,
      `SELECT "projectId", "userId", "participantPrefix" FROM "ProjectMember" ORDER BY "projectId", "createdAt"`,
    );
    expect(rows.map((r) => r.participantPrefix)).toEqual(['WS', 'WS2', 'WS3', null, 'RL', 'TO']);
  });

  it('the full migration history matches schema.prisma (no drift)', async () => {
    const url = await freshDatabase();
    await apply(url, migrations);
    expect(schemaDrift(url)).toBe('');
  });
});
