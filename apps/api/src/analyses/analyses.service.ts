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
  prepareAnalysisInput,
  type AnalysisQuestion,
  type Prisma,
} from '@fieldnotes/db';
import {
  analysisResultSchema,
  redactionCountsSchema,
  type AnalysisView,
  type ListAnalysesQuery,
  type Question,
  type RedactionPreview,
} from '@fieldnotes/shared';
import { isUniqueViolation } from '../common/database-errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { JobQueues } from '../queues/job-queues.js';

const logger = new Logger('AnalysesService');

const viewSelect = {
  id: true,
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
  redactions: true,
  model: true,
  resultJson: true,
  error: true,
  form: { select: { title: true } },
  requestedBy: { select: { id: true, name: true } },
} satisfies Prisma.AnalysisSelect;

type ViewRow = Prisma.AnalysisGetPayload<{ select: typeof viewSelect }>;

@Injectable()
export class AnalysesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: JobQueues,
  ) {}

  /**
   * Starts an AI theme analysis of one question's answers, or returns the one
   * already in progress for that question (`created: false`).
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

    let row: ViewRow;
    try {
      row = await this.prisma.analysis.create({
        data: { formId, questionId, questionLabel: question.label, requestedById },
        select: viewSelect,
      });
    } catch (error) {
      // One analysis in progress per question (a unique index), which also
      // settles two requests arriving at the same moment.
      if (!isUniqueViolation(error, 'Analysis_one_in_progress_per_question')) {
        throw error;
      }
      const inProgress = await this.prisma.analysis.findFirst({
        where: { formId, questionId, status: { in: ['QUEUED', 'RUNNING'] } },
        select: viewSelect,
      });
      if (!inProgress) {
        throw new ConflictException('An analysis of this question just finished. Please request again.');
      }
      return { created: false, view: toView(inProgress) };
    }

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
    return { created: true, view: toView(row) };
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

  async list(projectId: string, query: ListAnalysesQuery): Promise<AnalysisView[]> {
    const rows = await this.prisma.analysis.findMany({
      where: { formId: query.formId, form: { projectId } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
      select: viewSelect,
    });
    return rows.map(toView);
  }

  async findOne(projectId: string, id: string): Promise<AnalysisView> {
    const row = await this.prisma.analysis.findFirst({ where: { id, form: { projectId } }, select: viewSelect });
    if (!row) {
      throw new NotFoundException(`Analysis ${id} not found.`);
    }
    return toView(row);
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

function toView(row: ViewRow): AnalysisView {
  const iso = (date: Date | null) => date?.toISOString() ?? null;
  return {
    id: row.id,
    formId: row.formId,
    formTitle: row.form.title,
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
    redactions: row.redactions === null ? null : redactionCountsSchema.parse(row.redactions),
    model: row.model,
    result: row.resultJson === null ? null : analysisResultSchema.parse(row.resultJson),
    error: row.error,
  };
}
