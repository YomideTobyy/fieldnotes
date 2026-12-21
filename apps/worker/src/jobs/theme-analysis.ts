import {
  loadAiSwitches,
  loadAnalysisQuestion,
  loadInterviewQuestion,
  prepareAnalysisInput,
  prepareInterviewQuestionInput,
  prepareProjectInput,
  Prisma,
  type PrismaClient,
  withoutAnyQuotes,
} from '@fieldnotes/db';
import {
  aiBlockMessage,
  aiSwitchBlock,
  themeAnalysisJobSchema,
  type AiConfig,
  type AnalysisResult,
  type RedactionCounts,
} from '@fieldnotes/shared';
import { UnrecoverableError } from 'bullmq';
import { ThemeModelError, type RawTheme, type ThemeKind, type ThemeModel } from '../ai/theme-model.js';
import { defineJob } from '../job-handler.js';

export interface ThemeAnalysisDeps {
  db: PrismaClient;
  themeModel: ThemeModel;
  /** The AI service `themeModel` sends to: what the switches must allow (Phase 10). */
  ai: Pick<AiConfig, 'provider' | 'providerName' | 'keyConfigured'>;
}

/** One numbered item sent to the model, and what it refers back to. */
export interface SentItem {
  submissionId: string | null;
  participantId: string | null;
  /** The text as sent (personal details removed). */
  redacted: string;
}

interface Prepared {
  kind: ThemeKind;
  label: string;
  available: number;
  items: SentItem[];
  shortened: number;
  redactions: RedactionCounts;
}

/**
 * Runs one AI theme analysis. Nothing is sent unless the platform's and the
 * project's AI switches both allow it at that moment (Phase 10): the API
 * checked them when the analysis was asked for, but the job may have waited
 * in the queue, or be a retry, so they are read again here, twice: before
 * starting, and right before sending.
 * 1. reads what is analysed from one database snapshot and removes personal
 *    details (only that redacted text ever leaves the server): one survey
 *    question's answers, one interview question across its interviews
 *    (notes and transcripts), or everything about a project's participants;
 * 2. asks the AI model for themes;
 * 3. checks the reply against what was sent (item numbers must exist,
 *    quotes must really appear in those items) and stores the result.
 */
/**
 * How long an erase or void may take between its start (the time its record
 * carries) and its end: one that started this much before an analysis's
 * snapshot may not be in it yet, and still counts as changing it.
 */
const REMOVAL_MARGIN_MS = 60_000;

export function themeAnalysisJob({ db, themeModel, ai }: ThemeAnalysisDeps) {
  /** Why this project's answers may not be sent now, in words; null when they may. */
  async function refusal(projectId: string): Promise<string | null> {
    const switches = await loadAiSwitches(db, projectId);
    const block = aiSwitchBlock(switches, ai);
    return block && aiBlockMessage(block, { providerName: ai.providerName, dailyLimit: switches.dailyLimit });
  }

  async function markFailed(analysisId: string, message: string) {
    await db.analysis.updateMany({
      where: { id: analysisId, status: { in: ['QUEUED', 'RUNNING'] } },
      data: { status: 'FAILED', finishedAt: new Date(), error: message },
    });
  }

  /** What to send, read inside the snapshot transaction. */
  async function prepare(
    tx: Prisma.TransactionClient,
    analysis: { scope: string; projectId: string; formId: string | null; questionId: string | null },
  ): Promise<Prepared> {
    if (analysis.scope === 'SURVEY_QUESTION') {
      const question = await loadAnalysisQuestion(tx, analysis.formId!, analysis.questionId!);
      if (question.status !== 'ok') {
        throw new UnrecoverableError(`This question can no longer be analysed (${question.status})`);
      }
      const input = await prepareAnalysisInput(tx, analysis.formId!, analysis.questionId!, question.personalQuestionIds);
      return {
        kind: 'survey_question',
        label: question.question.label,
        available: input.answersAvailable,
        items: input.answers.map((a) => ({ submissionId: a.submissionId, participantId: null, redacted: a.redacted })),
        shortened: 0,
        redactions: input.redactions,
      };
    }
    const input =
      analysis.scope === 'INTERVIEW_QUESTION'
        ? await (async () => {
            const question = await loadInterviewQuestion(tx, analysis.projectId, analysis.formId!, analysis.questionId!);
            if (question.status !== 'ok') {
              throw new UnrecoverableError(`This interview question can no longer be analysed (${question.status})`);
            }
            return prepareInterviewQuestionInput(tx, analysis.projectId, analysis.formId!, analysis.questionId!, question.label);
          })()
        : await prepareProjectInput(tx, analysis.projectId);
    return {
      kind: analysis.scope === 'INTERVIEW_QUESTION' ? 'interview_question' : 'project',
      label: input.label,
      available: input.documentsAvailable,
      items: input.documents.map((d) => ({ submissionId: d.submissionId, participantId: d.participantId, redacted: d.redacted })),
      shortened: input.documents.filter((d) => d.shortened).length,
      redactions: input.redactions,
    };
  }

  return defineJob({
    schema: themeAnalysisJobSchema,

    async run({ analysisId }, { attempt, maxAttempts, signal, log }) {
      const current = await db.analysis.findUnique({
        where: { id: analysisId },
        select: { status: true, scope: true, projectId: true, formId: true, questionId: true },
      });
      if (!current) {
        throw new UnrecoverableError(`Analysis ${analysisId} does not exist`);
      }
      const refused = await refusal(current.projectId);
      if (refused) {
        await markFailed(analysisId, refused);
        log.info(`analysis ${analysisId}: ${refused}`);
        return { refused };
      }
      const claimed = await db.analysis.updateMany({
        where: { id: analysisId, status: { in: ['QUEUED', 'RUNNING'] } },
        data: { status: 'RUNNING', startedAt: new Date(), attempts: attempt, error: null },
      });
      if (claimed.count === 0) {
        log.info(`analysis ${analysisId} is already ${current.status}; nothing to do`);
        return { skipped: current.status };
      }

      try {
        // 1. One consistent, read-only snapshot. (The AI call happens after
        // the transaction: a database transaction shouldn't stay open for it.)
        const { snapshotAt, input } = await db.$transaction(
          async (tx) => {
            await tx.$executeRaw`SET TRANSACTION READ ONLY`;
            const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT now() AS now`;
            return { snapshotAt: now, input: await prepare(tx, current) };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 60_000, maxWait: 10_000 },
        );
        if (input.items.length === 0) {
          throw new UnrecoverableError(
            current.scope === 'SURVEY_QUESTION' ? 'There are no answers to analyse.' : 'There is nothing to analyse yet (no notes or transcripts).',
          );
        }

        // 2. Only the redacted text is sent, with runs of whitespace (line
        // breaks...) collapsed so each item is one numbered line.
        const sent = input.items.map((item) => oneLine(item.redacted));
        // Collecting takes a moment: switched off meanwhile means not sent.
        const refusedNow = await refusal(current.projectId);
        if (refusedNow) throw new UnrecoverableError(refusedNow);
        const output = await themeModel.analyse({ kind: input.kind, questionLabel: input.label, answers: sent }, signal);

        // 3. Check and store.
        const checked = checkedResult(output, input.items, sent);
        // Something it may have read was erased while it ran (Phase 11b): its
        // quotes may come from it, so none are kept; voided or restored: the
        // result is out of date. Read under the row's lock, so an erase can't
        // slip in between. Two ways to know: the erase marked this analysis,
        // or (it started while an erase was still in progress) the project's
        // removal record has an entry from around the snapshot or later.
        const result = await db.$transaction(async (tx) => {
          const [now] = await tx.$queryRaw<{ quotesRemoved: boolean }[]>`
            SELECT "quotesRemoved" FROM "Analysis" WHERE "id" = ${analysisId}::uuid FOR UPDATE`;
          const since = await tx.removalRecord.findMany({
            where: { projectId: current.projectId, createdAt: { gte: new Date(snapshotAt.getTime() - REMOVAL_MARGIN_MS) } },
            select: { action: true },
            take: 100,
          });
          const stripped = Boolean(now?.quotesRemoved) || since.some((r) => r.action === 'ERASED');
          const kept = stripped ? withoutAnyQuotes(checked) : checked;
          await tx.analysis.update({
            where: { id: analysisId },
            data: {
              status: 'SUCCEEDED',
              finishedAt: new Date(),
              snapshotAt,
              answersAvailable: input.available,
              answersAnalysed: input.items.length,
              documentsShortened: current.scope === 'SURVEY_QUESTION' ? null : input.shortened,
              redactions: input.redactions,
              model: output.model,
              resultJson: kept,
              ...(stripped ? { quotesRemoved: true } : {}),
              ...(since.length > 0 ? { outdatedAt: new Date() } : {}),
              inputTokens: output.inputTokens,
              outputTokens: output.outputTokens,
              error: null,
            },
          });
          return kept;
        });
        log.info(
          `analysis ${analysisId}: ${result.themes.length} themes from ${input.items.length} items ` +
            `(${output.inputTokens} input / ${output.outputTokens} output tokens, ${output.model})`,
        );
        return { themes: result.themes.length };
      } catch (caught) {
        // AI errors that retrying can't fix (bad credentials, a refusal...)
        // stop at once, so they don't cost money three times.
        const error =
          caught instanceof ThemeModelError && !caught.retryable ? new UnrecoverableError(caught.message) : caught;
        const message = describeError(error);
        const final = error instanceof UnrecoverableError || attempt >= maxAttempts;
        try {
          if (final) {
            await markFailed(analysisId, message);
          } else {
            await db.analysis.updateMany({
              where: { id: analysisId, status: 'RUNNING' },
              data: { status: 'QUEUED', error: `Try ${attempt} of ${maxAttempts} failed (${message}); retrying.` },
            });
          }
        } catch (recordError) {
          log.error(`analysis ${analysisId}: could not record the failure: ${describeError(recordError)}`);
        }
        throw error;
      }
    },

    async onFailed({ analysisId }, error) {
      await markFailed(analysisId, describeError(error));
    },
  });
}

/** Checks the model's reply against what was sent, and keeps only what holds up. */
export function checkedResult(
  output: { summary: string; themes: RawTheme[] },
  items: (SentItem | { submissionId: string })[],
  sent: string[],
): AnalysisResult {
  const unique = (values: (string | null | undefined)[]) => [...new Set(values.filter((v): v is string => typeof v === 'string'))];
  const themes = output.themes
    .map((theme) => {
      // Item numbers must exist (1..n); each counted once.
      const numbers = [...new Set(theme.answers)].filter((n) => Number.isInteger(n) && n >= 1 && n <= items.length);
      // A quote must really be in one of the theme's items, so nothing
      // invented (or un-redacted) is ever shown as someone's words.
      const quotes = [...new Set(theme.quotes.map((q) => oneLine(q).replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')))]
        .filter((quote) => quote.length > 0 && numbers.some((n) => sent[n - 1]!.includes(quote)))
        .slice(0, 3);
      const chosen = numbers.map((n) => items[n - 1]!);
      return {
        title: theme.title.trim(),
        description: theme.description.trim(),
        answerCount: numbers.length,
        submissionIds: unique(chosen.map((i) => i.submissionId)),
        participantIds: unique(chosen.map((i) => ('participantId' in i ? i.participantId : null))),
        quotes,
      };
    })
    .filter((theme) => theme.answerCount > 0 && theme.title.length > 0)
    .sort((a, b) => b.answerCount - a.answerCount);
  return { summary: output.summary.trim(), themes };
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, ' ').trim().slice(0, 500) || 'unknown error';
}
