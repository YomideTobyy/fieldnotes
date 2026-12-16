import { randomInt, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@fieldnotes/db';
import {
  formDefinitionSchema,
  interviewEntrySchema,
  interviewGuideProblems,
  normalizeEmail,
  participantCode,
  validateAnswers,
  type FormDefinition,
  type InterviewEntry,
} from '@fieldnotes/shared';
import type { PasswordService } from '../users/password.service.js';
import {
  DEMO_CONSENT_NOTE,
  DEMO_GUIDE,
  DEMO_GUIDE_TITLE,
  DEMO_PARTICIPANT_PREFIX,
  DEMO_PARTICIPANTS,
  DEMO_PROJECT_DESCRIPTION,
  DEMO_PROJECT_NAME,
  DEMO_SURVEY,
  DEMO_SURVEY_TITLE,
  type DemoInterview,
} from './demo-data.js';

// What `pnpm seed:demo` (seed-demo.ts) puts in the database. Running it again
// gives both demo accounts a new password and adds only what is missing:
// nothing is duplicated, changed or deleted. It never touches the AI
// switches: those stay off until someone turns them on in the dashboard.

const LEAD = { email: 'demo.lead@example.com', name: 'Demo Research Lead' };
const WORKER = { email: 'demo.worker@example.com', name: 'Demo Field Worker', prefix: 'DW' };
/** Easy to type on a phone: no 0/O, 1/l/I. */
const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DAY_MS = 24 * 60 * 60_000;
const MINUTE_MS = 60_000;

export interface DemoAccount {
  id: string;
  email: string;
  password: string;
}

export interface DemoResult {
  projectId: string;
  projectName: string;
  lead: DemoAccount;
  worker: DemoAccount;
  /** null: DW belongs to someone else in the project (set by hand). */
  prefix: string | null;
  /** How many made-up participants were added now (0: they were already there). */
  participantsAdded: number;
}

function readablePassword(): string {
  const chars = Array.from({ length: 16 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return chars.match(/.{4}/g)!.join('-');
}

/** The demo content follows the same rules as anything a phone would send. */
function checkDemoData() {
  formDefinitionSchema.parse(DEMO_SURVEY);
  formDefinitionSchema.parse(DEMO_GUIDE);
  if (interviewGuideProblems(DEMO_GUIDE).length > 0) throw new Error('The demo guide must have open questions only.');
  for (const person of DEMO_PARTICIPANTS) {
    const errors = validateAnswers(DEMO_SURVEY, person.survey);
    if (errors.length > 0) throw new Error(`Demo survey answers are not valid: ${errors[0]!.message}`);
  }
}

function demoEntries(notes: DemoInterview['notes']): InterviewEntry[] {
  return notes.flatMap((item, index) => {
    if (!DEMO_GUIDE.questions.some((q) => q.id === item.question)) {
      throw new Error(`The demo guide has no question "${item.question}".`);
    }
    const key = `q${index + 1}`;
    const entries: InterviewEntry[] = [{ key, questionId: item.question, parentKey: null, prompt: null, notes: item.notes }];
    if (item.followUp) entries.push({ key: `${key}-f1`, questionId: null, parentKey: key, ...item.followUp });
    return entries.map((entry) => interviewEntrySchema.parse(entry));
  });
}

export async function seedDemoProject(db: PrismaClient, passwords: PasswordService): Promise<DemoResult> {
  checkDemoData();

  // Two demo accounts: created, or given a new password (old sessions ended).
  const account = async (who: { email: string; name: string }): Promise<DemoAccount> => {
    const email = normalizeEmail(who.email);
    const password = readablePassword();
    const passwordHash = await passwords.hash(password);
    const existing = await db.user.findUnique({ where: { email }, select: { id: true, isPlatformOwner: true } });
    if (existing?.isPlatformOwner) {
      throw new Error(`${email} runs this server (platform owner); not changing it.`);
    }
    if (existing) {
      await db.$transaction([
        db.user.update({ where: { id: existing.id }, data: { passwordHash, isActive: true, name: who.name } }),
        db.session.updateMany({
          where: { userId: existing.id, revokedAt: null },
          data: { revokedAt: new Date(), revokedReason: 'password_reset' },
        }),
      ]);
      return { id: existing.id, email, password };
    }
    const created = await db.user.create({ data: { email, name: who.name, passwordHash }, select: { id: true } });
    return { id: created.id, email, password };
  };
  const lead = await account(LEAD);
  const worker = await account(WORKER);

  // Only a project the demo lead leads: someone else's project with this name is left alone.
  const project =
    (await db.project.findFirst({
      where: { name: DEMO_PROJECT_NAME, members: { some: { userId: lead.id, role: 'OWNER' } } },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    })) ??
    (await db.project.create({
      data: {
        name: DEMO_PROJECT_NAME,
        description: DEMO_PROJECT_DESCRIPTION,
        members: { create: { userId: lead.id, role: 'OWNER' } },
      },
      select: { id: true },
    }));

  // The prefix may be taken by someone else in the demo project (set by hand): then keep theirs.
  const prefixHolder = await db.projectMember.findFirst({
    where: { projectId: project.id, participantPrefix: WORKER.prefix, NOT: { userId: worker.id } },
    select: { userId: true },
  });
  const prefix = prefixHolder ? null : WORKER.prefix;
  await db.projectMember.upsert({
    where: { projectId_userId: { projectId: project.id, userId: worker.id } },
    create: { projectId: project.id, userId: worker.id, role: 'COLLECTOR', participantPrefix: prefix },
    update: { role: 'COLLECTOR', ...(prefix ? { participantPrefix: prefix } : {}) },
  });

  // The two forms, published (only if not there yet: published versions never change).
  const published = async (title: string, kind: 'SURVEY' | 'INTERVIEW_GUIDE', definition: FormDefinition) => {
    const existing = await db.formVersion.findFirst({
      where: { version: 1, form: { projectId: project.id, title } },
      select: { id: true },
    });
    if (existing) return existing.id;
    const form = await db.form.create({
      data: {
        projectId: project.id,
        title,
        kind,
        createdById: lead.id,
        versions: { create: { version: 1, schemaJson: definition, publishedAt: new Date() } },
      },
      select: { versions: { select: { id: true } } },
    });
    return form.versions[0]!.id;
  };
  const surveyVersionId = await published(DEMO_SURVEY_TITLE, 'SURVEY', DEMO_SURVEY);
  const guideVersionId = await published(DEMO_GUIDE_TITLE, 'INTERVIEW_GUIDE', DEMO_GUIDE);

  // The made-up people, with their surveys, interviews and transcripts: each
  // person in one transaction, skipped if their code is already there.
  let participantsAdded = 0;
  const now = Date.now();
  for (const [index, person] of DEMO_PARTICIPANTS.entries()) {
    const code = participantCode(DEMO_PARTICIPANT_PREFIX, index + 1);
    const there = await db.participant.findUnique({
      where: { projectId_code: { projectId: project.id, code } },
      select: { id: true },
    });
    if (there) continue;
    const met = new Date(now - person.daysAgo * DAY_MS);
    const participantId = randomUUID();
    await db.$transaction(async (tx) => {
      await tx.participant.create({
        data: {
          id: participantId,
          projectId: project.id,
          code,
          createdById: worker.id,
          consentDate: new Date(met.toISOString().slice(0, 10)),
          recordingConsent: person.recordingConsent,
          consentNote: DEMO_CONSENT_NOTE,
          createdAt: met,
        },
      });
      await tx.submission.create({
        data: {
          id: randomUUID(),
          formVersionId: surveyVersionId,
          enumeratorId: worker.id,
          participantId,
          answersJson: person.survey as Prisma.InputJsonObject,
          collectedAt: new Date(met.getTime() + 10 * MINUTE_MS),
        },
      });
      if (person.interview) {
        await tx.interview.create({
          data: {
            id: randomUUID(),
            participantId,
            formVersionId: guideVersionId,
            interviewerId: worker.id,
            startedAt: new Date(met.getTime() + 20 * MINUTE_MS),
            endedAt: new Date(met.getTime() + 55 * MINUTE_MS),
            entriesJson: demoEntries(person.interview.notes) as Prisma.InputJsonArray,
            transcript: { create: { text: person.interview.transcript, updatedById: worker.id, updatedAt: new Date() } },
          },
        });
      }
    });
    participantsAdded += 1;
  }

  return { projectId: project.id, projectName: DEMO_PROJECT_NAME, lead, worker, prefix, participantsAdded };
}
