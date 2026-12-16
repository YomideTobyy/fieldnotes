import type { NestExpressApplication } from '@nestjs/platform-express';
import { prepareProjectInput } from '@fieldnotes/db';
import { formDefinitionSchema, syncParticipantItemSchema } from '@fieldnotes/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { DEMO_PARTICIPANTS, DEMO_PROJECT_NAME } from '../src/scripts/demo-data.js';
import { seedDemoProject, type DemoResult } from '../src/scripts/demo-project.js';
import { PasswordService } from '../src/users/password.service.js';
import { createAccount, createProject, startApp } from './helpers.js';

// Phase 10: `pnpm seed:demo` makes a clearly labelled project of made-up
// people that AI themes work on, so a demo never needs real data.
describe('the demo project (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let demo: DemoResult;
  const api = () => request(app.getHttpServer());
  const signIn = async (who: { email: string; password: string }) => {
    const res = await api().post('/auth/login').send({ email: who.email, password: who.password }).expect(200);
    return { Authorization: `Bearer ${res.body.accessToken}` };
  };
  const everything = async () => {
    const inProject = { participant: { projectId: demo.projectId } };
    return {
      participants: await prisma.participant.count({ where: { projectId: demo.projectId } }),
      surveys: await prisma.submission.count({ where: inProject }),
      interviews: await prisma.interview.count({ where: inProject }),
      transcripts: await prisma.transcript.count({ where: { interview: inProject } }),
      forms: await prisma.form.count({ where: { projectId: demo.projectId } }),
    };
  };
  const interviews = DEMO_PARTICIPANTS.filter((p) => p.interview).length;

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    demo = await seedDemoProject(prisma, new PasswordService());
  });
  afterAll(async () => {
    await app?.close();
  });

  it('is labelled as made up, and every participant says so', async () => {
    const project = await prisma.project.findUniqueOrThrow({ where: { id: demo.projectId } });
    expect(project.name).toMatch(/^DEMO \(made-up data\)/);
    expect(project.description).toMatch(/made up/);
    const people = await prisma.participant.findMany({ where: { projectId: demo.projectId } });
    expect(people).toHaveLength(DEMO_PARTICIPANTS.length);
    for (const person of people) {
      expect(person.code).toMatch(/^DEMO-\d{3}$/);
      syncParticipantItemSchema.shape.code.parse(person.code);
      expect(person.consentNote).toMatch(/Made-up participant/);
    }
    // Only people who "agreed to be recorded" have an interview.
    expect(await prisma.interview.count({ where: { participant: { projectId: demo.projectId, recordingConsent: false } } })).toBe(0);
    for (const version of await prisma.formVersion.findMany({ where: { form: { projectId: demo.projectId } } })) {
      formDefinitionSchema.parse(version.schemaJson);
    }
  });

  it('can be run again: new passwords, nothing twice', async () => {
    const before = await everything();
    expect(before).toEqual({ participants: 8, surveys: 8, interviews, transcripts: interviews, forms: 2 });
    const first = demo;
    demo = await seedDemoProject(prisma, new PasswordService());
    expect(demo).toMatchObject({ projectId: first.projectId, participantsAdded: 0 });
    expect(await everything()).toEqual(before);
    await api().post('/auth/login').send({ email: first.lead.email, password: first.lead.password }).expect(401);
    await signIn(demo.lead);
  });

  it("leaves someone else's project with the same name alone", async () => {
    const other = await createAccount(app, 'Someone Else');
    const theirs = await createProject(app, other, DEMO_PROJECT_NAME);
    const first = demo;
    demo = await seedDemoProject(prisma, new PasswordService());
    expect(demo.projectId).toBe(first.projectId);
    expect(await prisma.participant.count({ where: { projectId: theirs } })).toBe(0);
    expect(await prisma.projectMember.count({ where: { projectId: theirs } })).toBe(1);
  });

  it('has enough for each kind of AI themes, with the invented phone number, email and names removed; the switches stay off', async () => {
    const lead = await signIn(demo.lead);
    const base = `/projects/${demo.projectId}`;
    expect((await api().get(`${base}/ai`).set(lead).expect(200)).body).toMatchObject({ enabled: false, record: [] });
    expect((await prisma.platformSettings.findUniqueOrThrow({ where: { id: 1 } })).aiEnabled).toBe(false);

    // Everything in the project.
    const input = await prepareProjectInput(prisma, demo.projectId);
    expect(input.documents.map((d) => d.participantCode).sort()).toEqual(DEMO_PARTICIPANTS.map((_, i) => `DEMO-00${i + 1}`));
    expect(input.redactions).toMatchObject({ phone: 1, email: 1 });
    expect(input.redactions.name).toBeGreaterThan(0);
    expect(input.documents.map((d) => d.redacted).join('\n')).not.toMatch(/555 0134|@example\.com|Chidi|Madeupson/);

    // A survey question, and an interview question.
    const forms = await prisma.form.findMany({ where: { projectId: demo.projectId } });
    const survey = forms.find((f) => f.kind === 'SURVEY')!;
    const guide = forms.find((f) => f.kind === 'INTERVIEW_GUIDE')!;
    const question = await api().get(`${base}/forms/${survey.id}/questions/hardest/redaction-preview`).set(lead).expect(200);
    expect(question.body).toMatchObject({ answersAvailable: 8 });
    const interview = await api().get(`${base}/forms/${guide.id}/questions/networks/theme-preview`).set(lead).expect(200);
    expect(interview.body).toMatchObject({ documentsAvailable: 4, documentsSent: 4 });
  });
});
