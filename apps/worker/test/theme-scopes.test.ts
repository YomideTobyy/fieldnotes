import { randomUUID } from 'node:crypto';
import { prepareInterviewQuestionInput, prepareProjectInput, PrismaClient, prismaClientOptions } from '@fieldnotes/db';
import { analysisResultSchema, type FormDefinition } from '@fieldnotes/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ThemeModel, ThemeModelInput, ThemeModelOutput } from '../src/ai/theme-model.js';
import type { JobContext } from '../src/job-handler.js';
import { themeAnalysisJob } from '../src/jobs/theme-analysis.js';
import { silentLogger } from '../src/logger.js';

// Phase 7: themes of one interview question across its interviews, and of
// everything in a project. Real Postgres test database, fake AI model.

const guide: FormDefinition = {
  questions: [
    { id: 'arrival', type: 'long_text', label: 'How did you come to Cape Town?', required: false },
    { id: 'work', type: 'long_text', label: 'How do you make a living?', required: false },
  ],
};
const survey: FormDefinition = {
  questions: [
    { id: 'name', type: 'short_text', label: 'Respondent name', required: false },
    { id: 'years', type: 'number', label: 'Years in Cape Town', required: true },
    { id: 'hopes', type: 'long_text', label: 'Your hopes', required: false },
  ],
};

/** The AI service the fake model stands for; both switches are on unless a test says otherwise. */
const ai = { provider: 'openai', providerName: 'OpenAI', keyConfigured: true } as const;

function fakeModel(reply: Partial<ThemeModelOutput>) {
  const received: ThemeModelInput[] = [];
  const model: ThemeModel = {
    async analyse(input) {
      received.push(input);
      return { summary: 'S', themes: [], model: 'gpt-test', inputTokens: 1, outputTokens: 1, ...reply };
    },
  };
  return { model, received };
}

const context: JobContext = { jobId: 'direct', attempt: 1, maxAttempts: 3, signal: new AbortController().signal, log: silentLogger };

describe('theme analyses of interviews and whole projects (real Postgres test database)', () => {
  let db: PrismaClient;
  let leadId: string;
  let projectId: string;
  let guideFormId: string;
  const people: Record<'ada' | 'bola' | 'chi', string> = { ada: '', bola: '', chi: '' };

  beforeAll(async () => {
    db = new PrismaClient(prismaClientOptions(process.env.DATABASE_URL!));
    await db.platformSettings.update({ where: { id: 1 }, data: { aiEnabled: true } });
    leadId = (await db.user.create({ data: { email: `lead-${randomUUID()}@example.com`, passwordHash: 'x', name: 'Taiwo Ojo' } })).id;
    projectId = (await db.project.create({ data: { name: 'Livelihoods', aiProvider: 'openai' } })).id;

    const guideForm = await db.form.create({ data: { projectId, kind: 'INTERVIEW_GUIDE', title: 'Guide', createdById: leadId } });
    guideFormId = guideForm.id;
    const guideVersion = await db.formVersion.create({ data: { formId: guideForm.id, version: 1, schemaJson: guide, publishedAt: new Date() } });
    const surveyForm = await db.form.create({ data: { projectId, title: 'Survey', createdById: leadId } });
    const surveyVersion = await db.formVersion.create({ data: { formId: surveyForm.id, version: 1, schemaJson: survey, publishedAt: new Date() } });

    const participant = async (code: string, createdAt: string) =>
      (await db.participant.create({
        data: { id: randomUUID(), projectId, code, createdById: leadId, consentDate: new Date('2026-11-01'), recordingConsent: true, createdAt: new Date(createdAt) },
      })).id;
    people.ada = await participant('TO-001', '2026-11-01T09:00:00Z');
    people.bola = await participant('TO-002', '2026-11-02T09:00:00Z');
    people.chi = await participant('TO-003', '2026-11-03T09:00:00Z');

    const interview = async (participantId: string, startedAt: string, entries: object[], transcript?: string) => {
      const id = randomUUID();
      await db.interview.create({
        data: { id, participantId, formVersionId: guideVersion.id, interviewerId: leadId, startedAt: new Date(startedAt), endedAt: new Date(startedAt), entriesJson: entries },
      });
      if (transcript) await db.transcript.create({ data: { interviewId: id, text: transcript, updatedById: leadId, updatedAt: new Date() } });
    };
    // Ada: notes and a follow-up on "arrival", and a transcript naming the interviewer.
    await interview(
      people.ada,
      '2026-11-10T09:00:00Z',
      [
        { key: 'q1', questionId: 'arrival', parentKey: null, prompt: null, notes: 'Came by road' },
        { key: 'f1', questionId: null, parentKey: 'q1', prompt: 'Who helped you?', notes: 'A cousin in Bellville' },
        { key: 'q2', questionId: 'work', parentKey: null, prompt: null, notes: 'Sells phones' },
      ],
      'Taiwo Ojo: Welcome.\nParticipant: I came by road through Joburg. Call me on 082 555 1234.',
    );
    // Bola: "arrival" asked, transcript only.
    await interview(people.bola, '2026-11-11T09:00:00Z', [{ key: 'q1', questionId: 'arrival', parentKey: null, prompt: null, notes: '' }], 'Participant: I flew in to study, then stayed.');
    // Chi: "arrival" never asked.
    await interview(people.chi, '2026-11-12T09:00:00Z', [{ key: 'q2', questionId: 'work', parentKey: null, prompt: null, notes: 'Hair salon' }]);

    // Surveys: Chi's (with a name to remove), and one without a participant.
    await db.submission.create({
      data: { id: randomUUID(), formVersionId: surveyVersion.id, enumeratorId: leadId, participantId: people.chi, answersJson: { name: 'Chidinma Eze', years: 4, hopes: 'Chidinma wants her own salon' }, collectedAt: new Date('2026-11-12T10:00:00Z') },
    });
    await db.submission.create({
      data: { id: randomUUID(), formVersionId: surveyVersion.id, enumeratorId: leadId, answersJson: { years: 1, hopes: 'A steady job' }, collectedAt: new Date('2026-11-13T10:00:00Z') },
    });
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it('an interview question: per interview where it was asked, the notes, follow-ups and transcript, personal details removed', async () => {
    const input = await prepareInterviewQuestionInput(db, projectId, guideFormId, 'arrival', 'How did you come to Cape Town?');
    // Newest first; Chi was never asked it.
    expect(input.documents.map((d) => d.participantCode)).toEqual(['TO-002', 'TO-001']);
    expect(input.documentsAvailable).toBe(2);
    const ada = input.documents[1]!.redacted;
    expect(ada).toContain("Interviewer's notes on this question: Came by road");
    expect(ada).toContain('Follow-up asked: "Who helped you?". Interviewer\'s notes: A cousin in Bellville');
    expect(ada).toContain('[NAME]: Welcome.');
    expect(ada).toContain('[PHONE]');
    expect(ada).not.toMatch(/Taiwo|082/);
    // The other question's notes are not part of it.
    expect(ada).not.toContain('Sells phones');
    expect(input.redactions).toMatchObject({ name: 1, phone: 1 });
  });

  it('too long for one request: each interview gets a fair share, and the shortening is counted', async () => {
    const input = await prepareInterviewQuestionInput(db, projectId, guideFormId, 'arrival', 'Q', { maxDocuments: 300, maxCharacters: 200 });
    expect(input.documents.reduce((sum, d) => sum + d.redacted.length, 0)).toBeLessThanOrEqual(200);
    expect(input.documents.filter((d) => d.shortened)).toHaveLength(1);
    expect(input.documents.find((d) => d.shortened)!.redacted).toMatch(/\[\.\.\.\]$/);
  });

  it('the whole project: one item per participant (surveys, notes, transcripts), plus responses without one', async () => {
    const input = await prepareProjectInput(db, projectId);
    expect(input.documents.map((d) => d.participantCode)).toEqual(['TO-003', 'TO-002', 'TO-001', null]);
    const chi = input.documents[0]!.redacted;
    expect(chi).toContain('Survey "Survey":\nYears in Cape Town: 4\nYour hopes: [NAME] wants her own salon');
    expect(chi).not.toContain('Respondent name'); // a personal question: left out
    expect(chi).toContain("How do you make a living? - interviewer's notes: Hair salon");
    expect(input.documents[2]!.redacted).toContain("Follow-up: Who helped you? - interviewer's notes: A cousin in Bellville");
    expect(input.documents[3]).toMatchObject({ participantId: null, submissionId: expect.any(String) });
  });

  it('runs an interview-question analysis: the right instructions, themes linked to participants', async () => {
    const analysis = await db.analysis.create({
      data: { projectId, scope: 'INTERVIEW_QUESTION', target: `${guideFormId}:arrival`, formId: guideFormId, questionId: 'arrival', questionLabel: 'How did you come to Cape Town?', requestedById: leadId },
    });
    const { model, received } = fakeModel({
      themes: [{ title: 'Came by road', description: 'Overland.', answers: [2, 7], quotes: ['I came by road through Joburg.', 'invented'] }],
    });
    await themeAnalysisJob({ db, themeModel: model, ai }).run({ analysisId: analysis.id }, context);

    expect(received[0]).toMatchObject({ kind: 'interview_question', questionLabel: 'How did you come to Cape Town?' });
    expect(received[0]!.answers).toHaveLength(2);
    const row = await db.analysis.findUniqueOrThrow({ where: { id: analysis.id } });
    expect(row).toMatchObject({ status: 'SUCCEEDED', answersAvailable: 2, answersAnalysed: 2, documentsShortened: 0 });
    const result = analysisResultSchema.parse(row.resultJson);
    expect(result.themes).toEqual([
      { title: 'Came by road', description: 'Overland.', answerCount: 1, submissionIds: [], participantIds: [people.ada], quotes: ['I came by road through Joburg.'] },
    ]);
  });

  it('with a switch off, neither kind sends anything', async () => {
    const { model, received } = fakeModel({});
    await db.project.update({ where: { id: projectId }, data: { aiProvider: null } });
    try {
      for (const scope of [
        { scope: 'INTERVIEW_QUESTION' as const, target: `${guideFormId}:arrival`, formId: guideFormId, questionId: 'arrival' },
        { scope: 'PROJECT' as const, target: 'project' },
      ]) {
        const analysis = await db.analysis.create({ data: { projectId, ...scope, questionLabel: 'x', requestedById: leadId } });
        await themeAnalysisJob({ db, themeModel: model, ai }).run({ analysisId: analysis.id }, context);
        expect((await db.analysis.findUniqueOrThrow({ where: { id: analysis.id } })).status).toBe('FAILED');
      }
      expect(received).toEqual([]);
    } finally {
      await db.project.update({ where: { id: projectId }, data: { aiProvider: ai.provider } });
    }
  });

  it('runs a whole-project analysis: participants and responses without one, each linked', async () => {
    const analysis = await db.analysis.create({
      data: { projectId, scope: 'PROJECT', target: 'project', questionLabel: 'Everything in the project', requestedById: leadId },
    });
    const { model, received } = fakeModel({ themes: [{ title: 'Work', description: 'Jobs.', answers: [1, 4], quotes: [] }] });
    await themeAnalysisJob({ db, themeModel: model, ai }).run({ analysisId: analysis.id }, context);
    expect(received[0]!.kind).toBe('project');
    const row = await db.analysis.findUniqueOrThrow({ where: { id: analysis.id } });
    const theme = analysisResultSchema.parse(row.resultJson).themes[0]!;
    expect(theme.participantIds).toEqual([people.chi]);
    expect(theme.submissionIds).toHaveLength(1);
    expect(theme.answerCount).toBe(2);
  });

  it('the database keeps scope, form and target in agreement, and the form in the project', async () => {
    const otherProject = (await db.project.create({ data: { name: 'Other' } })).id;
    await expect(
      db.analysis.create({ data: { projectId: otherProject, scope: 'INTERVIEW_QUESTION', target: `${guideFormId}:arrival`, formId: guideFormId, questionId: 'arrival', questionLabel: 'x', requestedById: leadId } }),
    ).rejects.toThrow();
    await expect(
      db.analysis.create({ data: { projectId, scope: 'PROJECT', target: 'project', formId: guideFormId, questionLabel: 'x', requestedById: leadId } }),
    ).rejects.toThrow();
    await expect(
      db.analysis.create({ data: { projectId, scope: 'INTERVIEW_QUESTION', target: 'wrong', formId: guideFormId, questionId: 'arrival', questionLabel: 'x', requestedById: leadId } }),
    ).rejects.toThrow();
  });
});
