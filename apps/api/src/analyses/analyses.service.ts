import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  loadAnalysisQuestion,
  loadInterviewQuestion,
  prepareAnalysisInput,
  prepareInterviewQuestionInput,
  prepareProjectInput,
  type AnalysisQuestion,
  type Prisma,
  type ThemeInput,
} from '@fieldnotes/db';
import {
  analysisResultSchema,
  redactionCountsSchema,
  type AnalysisView,
  type ListAnalysesQuery,
  type Question,
  type RedactionPreview,
  type ThemePreview,
} from '@fieldnotes/shared';
import { AiService, lockProject } from '../ai/ai.service.js';
import { isUniqueViolation } from '../common/database-errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { JobQueues } from '../queues/job-queues.js';

const logger = new Logger('AnalysesService');

const viewSelect = {
  id: true,
  scope: true,
  formId: true,
  questionId: true,
  questionLabel: true,
  status: true,
  createdAt: true,
  startedAt: true,
  finishedAt: true,
  snapshotAt: true,
  attempts: true,
  answersAvailable: true,
  answersAnalysed: true,
  documentsShortened: true,
  redactions: true,
  model: true,
  resultJson: true,
  error: true,
  outdatedAt: true,
  quotesRemoved: true,
  form: { select: { title: true } },
  requestedBy: { select: { id: true, name: true } },
} satisfies Prisma.AnalysisSelect;

type ViewRow = Prisma.AnalysisGetPayload<{ select: typeof viewSelect }>;

/** How much of each interview or participant a preview shows (the analysis sends all of it). */
const PREVIEW_CHARACTERS = 4_000;

@Injectable()
export class AnalysesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: JobQueues,
    private readonly ai: AiService,
  ) {}

  /**
   * Starts an AI theme analysis of one survey question's answers, or returns
   * the one already in progress for that question (`created: false`).
   */
  async request(
    projectId: string,
    formId: string,
    questionId: string,
    requestedById: string,
  ): Promise<{ created: boolean; view: AnalysisView }> {
    const question = await this.analysableQuestion(projectId, formId, questionId);
    const { answersAvailable } = await prepareAnalysisInput(this.prisma, formId, questionId, [], {
      maxAnswers: 0,
      maxCharacters: 0,
    });
    if (answersAvailable === 0) {
      throw new ConflictException('This question has no answers yet, so there is nothing to analyse.');
    }
    return this.start(projectId, requestedById, {
      scope: 'SURVEY_QUESTION',
      target: `${formId}:${questionId}`,
      formId,
      questionId,
      questionLabel: question.label,
    });
  }

  /**
   * Phase 7: starts an analysis of one interview-guide question across all its
   * interviews in the project (the interviewers' notes and the transcripts).
   */
  async requestInterviewQuestion(
    projectId: string,
    formId: string,
    questionId: string,
    requestedById: string,
  ): Promise<{ created: boolean; view: AnalysisView }> {
    const label = await this.interviewQuestionLabel(projectId, formId, questionId);
    const input = await prepareInterviewQuestionInput(this.prisma, projectId, formId, questionId, label, { maxDocuments: 0, maxCharacters: 0 });
    if (input.documentsAvailable === 0) {
      throw new ConflictException(
        'No interview has notes or a transcript for this question yet, so there is nothing to analyse.',
      );
    }
    return this.start(projectId, requestedById, {
      scope: 'INTERVIEW_QUESTION',
      target: `${formId}:${questionId}`,
      formId,
      questionId,
      questionLabel: label,
    });
  }

  /** Phase 7: starts an analysis of everything collected in the project, participant by participant. */
  async requestProject(projectId: string, requestedById: string): Promise<{ created: boolean; view: AnalysisView }> {
    const input = await prepareProjectInput(this.prisma, projectId, { maxDocuments: 0, maxCharacters: 0 });
    if (input.documentsAvailable === 0) {
      throw new ConflictException('This project has no survey answers, interview notes or transcripts yet, so there is nothing to analyse.');
    }
    return this.start(projectId, requestedById, {
      scope: 'PROJECT',
      target: 'project',
      formId: null,
      questionId: null,
      questionLabel: 'Everything in the project',
    });
  }

  /**
   * Creates the analysis and queues it, or returns the one in progress for the
   * same target. Every kind of analysis starts here, so this is where the AI
   * switches and the daily limit are enforced (Phase 10), with the project
   * locked: switching off and parallel requests take turns with this.
   */
  private async start(
    projectId: string,
    requestedById: string,
    what: { scope: 'SURVEY_QUESTION' | 'INTERVIEW_QUESTION' | 'PROJECT'; target: string; formId: string | null; questionId: string | null; questionLabel: string },
  ): Promise<{ created: boolean; view: AnalysisView }> {
    const { row, created } = await this.prisma
      .$transaction(async (tx) => {
        await lockProject(tx, projectId);
        await this.ai.assertSwitchedOn(tx, projectId);
        const inProgress = await tx.analysis.findFirst({
          where: { projectId, target: what.target, status: { in: ['QUEUED', 'RUNNING'] } },
          select: viewSelect,
        });
        if (inProgress) return { row: inProgress, created: false };
        await this.ai.assertWithinDailyLimit(tx, projectId);
        return { row: await tx.analysis.create({ data: { projectId, requestedById, ...what }, select: viewSelect }), created: true };
      })
      .catch((error: unknown) => {
        // The database has the last word: one in progress per target (a unique index).
        if (isUniqueViolation(error, 'Analysis_one_in_progress_per_target')) {
          throw new ConflictException('An analysis of this was started just now. Reload the page.');
        }
        throw error;
      });
    if (!created) return { created, view: (await this.toViews(projectId, [row]))[0]! };

    try {
      await this.queues.addThemeAnalysis(row.id);
    } catch (error) {
      logger.error(`Could not queue analysis ${row.id}: ${(error as Error).message}`);
      await this.prisma.analysis.update({
        where: { id: row.id },
        data: {
          status: 'FAILED',
          finishedAt: new Date(),
          error: 'Could not queue the analysis: the job queue is unavailable.',
        },
      });
      throw new ServiceUnavailableException(
        'The analysis could not be started because the job queue is unavailable. Please try again later.',
      );
    }
    return { created: true, view: (await this.toViews(projectId, [row]))[0]! };
  }

  /**
   * Exactly what an analysis would send for some recent answers: the text
   * after personal details are removed, next to the original. Nothing is sent.
   */
  async preview(projectId: string, formId: string, questionId: string, limit: number): Promise<RedactionPreview> {
    const question = await this.analysableQuestion(projectId, formId, questionId);
    const personal = await loadAnalysisQuestion(this.prisma, formId, questionId);
    const input = await prepareAnalysisInput(
      this.prisma,
      formId,
      questionId,
      personal.status === 'ok' ? personal.personalQuestionIds : [],
      { maxAnswers: limit, maxCharacters: Number.MAX_SAFE_INTEGER },
    );
    return {
      questionLabel: question.label,
      answersAvailable: input.answersAvailable,
      samples: input.answers.map((a) => ({
        submissionId: a.submissionId,
        original: a.original,
        redacted: a.redacted,
      })),
      redactions: input.redactions,
    };
  }

  /** Phase 7: what an interview-question analysis would send (the first few interviews of it). Sends nothing. */
  async interviewQuestionPreview(projectId: string, formId: string, questionId: string, limit: number): Promise<ThemePreview> {
    const label = await this.interviewQuestionLabel(projectId, formId, questionId);
    return themePreview('INTERVIEW_QUESTION', await prepareInterviewQuestionInput(this.prisma, projectId, formId, questionId, label), limit);
  }

  /** Phase 7: what a whole-project analysis would send (the first few participants). Sends nothing. */
  async projectPreview(projectId: string, limit: number): Promise<ThemePreview> {
    return themePreview('PROJECT', await prepareProjectInput(this.prisma, projectId), limit);
  }

  async list(projectId: string, query: ListAnalysesQuery): Promise<AnalysisView[]> {
    const rows = await this.prisma.analysis.findMany({
      where: { projectId, formId: query.formId, scope: query.scope },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
      select: viewSelect,
    });
    return this.toViews(projectId, rows);
  }

  async findOne(projectId: string, id: string): Promise<AnalysisView> {
    const row = await this.prisma.analysis.findFirst({ where: { id, projectId }, select: viewSelect });
    if (!row) {
      throw new NotFoundException(`Analysis ${id} not found.`);
    }
    return (await this.toViews(projectId, [row]))[0]!;
  }

  /** The views, with the codes of the participants their themes refer to (only this project's). */
  private async toViews(projectId: string, rows: ViewRow[]): Promise<AnalysisView[]> {
    const results = rows.map((row) => (row.resultJson === null ? null : analysisResultSchema.parse(row.resultJson)));
    const ids = [...new Set(results.flatMap((r) => r?.themes.flatMap((t) => t.participantIds) ?? []))];
    const participants =
      ids.length === 0
        ? []
        : await this.prisma.participant.findMany({ where: { id: { in: ids }, projectId }, select: { id: true, code: true } });
    const codes = new Map(participants.map((p) => [p.id, p.code]));
    return rows.map((row, index) => {
      const result = results[index]!;
      const mine = new Set(result?.themes.flatMap((t) => t.participantIds) ?? []);
      return toView(
        row,
        result,
        [...mine].flatMap((id) => (codes.has(id) ? [{ id, code: codes.get(id)! }] : [])),
      );
    });
  }

  /** The interview question's label, or a clear error. The guide must be in projectId. */
  private async interviewQuestionLabel(projectId: string, formId: string, questionId: string): Promise<string> {
    const found = await loadInterviewQuestion(this.prisma, projectId, formId, questionId);
    switch (found.status) {
      case 'ok':
        return found.label;
      case 'form_not_found':
        throw new NotFoundException(`Form ${formId} not found.`);
      case 'not_a_guide':
        throw new BadRequestException('This form is a survey: analyse its questions from the form\'s AI themes tab.');
      case 'not_published':
        throw new ConflictException('This interview guide has no published version yet, so it has no interviews.');
      case 'question_not_found':
        throw new NotFoundException(`The guide's latest published version has no question "${questionId}".`);
    }
  }

  /** The question, or a clear error saying why it can't be analysed. The form must be in projectId. */
  private async analysableQuestion(projectId: string, formId: string, questionId: string): Promise<Question> {
    const inProject = await this.prisma.form.findFirst({ where: { id: formId, projectId }, select: { id: true } });
    const found: AnalysisQuestion = inProject
      ? await loadAnalysisQuestion(this.prisma, formId, questionId)
      : { status: 'form_not_found' };
    switch (found.status) {
      case 'ok':
        return found.question;
      case 'form_not_found':
        throw new NotFoundException(`Form ${formId} not found.`);
      case 'not_published':
        throw new ConflictException('This form has no published version yet, so it has no answers.');
      case 'question_not_found':
        throw new NotFoundException(`The form's latest published version has no question "${questionId}".`);
      case 'not_text':
        throw new BadRequestException('Only text questions (short_text, long_text) can be analysed.');
      case 'personal':
        throw new BadRequestException(
          'This question holds personal details (e.g. names or phone numbers), so it is never sent for AI analysis.',
        );
    }
  }
}

function themePreview(scope: 'INTERVIEW_QUESTION' | 'PROJECT', input: ThemeInput, limit: number): ThemePreview {
  const show = (text: string) => (text.length > PREVIEW_CHARACTERS ? `${text.slice(0, PREVIEW_CHARACTERS)} ...` : text);
  return {
    scope,
    label: input.label,
    documentsAvailable: input.documentsAvailable,
    documentsSent: input.documents.length,
    documentsShortened: input.documents.filter((d) => d.shortened).length,
    characters: input.documents.reduce((sum, d) => sum + d.redacted.length, 0),
    samples: input.documents.slice(0, limit).map((d) => ({
      participantCode: d.participantCode,
      original: show(d.original),
      redacted: show(d.redacted),
    })),
    redactions: input.redactions,
  };
}

function toView(row: ViewRow, result: AnalysisView['result'], participants: AnalysisView['participants']): AnalysisView {
  const iso = (date: Date | null) => date?.toISOString() ?? null;
  return {
    id: row.id,
    scope: row.scope,
    formId: row.formId,
    formTitle: row.form?.title ?? null,
    questionId: row.questionId,
    questionLabel: row.questionLabel,
    status: row.status,
    requestedBy: row.requestedBy,
    createdAt: row.createdAt.toISOString(),
    startedAt: iso(row.startedAt),
    finishedAt: iso(row.finishedAt),
    snapshotAt: iso(row.snapshotAt),
    attempts: row.attempts,
    answersAvailable: row.answersAvailable,
    answersAnalysed: row.answersAnalysed,
    documentsShortened: row.documentsShortened,
    redactions: row.redactions === null ? null : redactionCountsSchema.parse(row.redactions),
    model: row.model,
    result,
    error: row.error,
    outdatedAt: iso(row.outdatedAt),
    quotesRemoved: row.quotesRemoved,
    participants,
  };
}
