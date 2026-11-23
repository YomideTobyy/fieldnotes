import {
  loadAnalysisQuestion,
  prepareAnalysisInput,
  Prisma,
  type PreparedAnswer,
  type PrismaClient,
} from '@fieldnotes/db';
import { themeAnalysisJobSchema, type AnalysisResult } from '@fieldnotes/shared';
import { UnrecoverableError } from 'bullmq';
import { ThemeModelError, type RawTheme, type ThemeModel } from '../ai/theme-model.js';
import { defineJob } from '../job-handler.js';

export interface ThemeAnalysisDeps {
  db: PrismaClient;
  themeModel: ThemeModel;
}

/**
 * Runs one AI theme analysis:
 * 1. reads the question's answers from one database snapshot and removes
 *    personal details (only those redacted answers ever leave the server);
 * 2. asks the AI model for themes;
 * 3. checks the reply against what was sent (answer numbers must exist,
 *    quotes must really appear in those answers) and stores the result.
 */
export function themeAnalysisJob({ db, themeModel }: ThemeAnalysisDeps) {
  async function markFailed(analysisId: string, message: string) {
    await db.analysis.updateMany({
      where: { id: analysisId, status: { in: ['QUEUED', 'RUNNING'] } },
      data: { status: 'FAILED', finishedAt: new Date(), error: message },
    });
  }

  return defineJob({
    schema: themeAnalysisJobSchema,

    async run({ analysisId }, { attempt, maxAttempts, signal, log }) {
      const current = await db.analysis.findUnique({
        where: { id: analysisId },
        select: { status: true, formId: true, questionId: true },
      });
      if (!current) {
        throw new UnrecoverableError(`Analysis ${analysisId} does not exist`);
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
            const question = await loadAnalysisQuestion(tx, current.formId, current.questionId);
            if (question.status !== 'ok') {
              throw new UnrecoverableError(`This question can no longer be analysed (${question.status})`);
            }
            const prepared = await prepareAnalysisInput(
              tx,
              current.formId,
              current.questionId,
              question.personalQuestionIds,
            );
            return { snapshotAt: now, input: { ...prepared, questionLabel: question.question.label } };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 60_000, maxWait: 10_000 },
        );
        if (input.answers.length === 0) {
          throw new UnrecoverableError('There are no answers to analyse.');
        }

        // 2. Only the redacted text is sent, with runs of whitespace (line
        // breaks...) collapsed so each answer is one numbered line.
        const sent = input.answers.map((a) => oneLine(a.redacted));
        const output = await themeModel.analyse({ questionLabel: input.questionLabel, answers: sent }, signal);

        // 3. Check and store.
        const result = checkedResult(output, input.answers, sent);
        await db.analysis.update({
          where: { id: analysisId },
          data: {
            status: 'SUCCEEDED',
            finishedAt: new Date(),
            snapshotAt,
            answersAvailable: input.answersAvailable,
            answersAnalysed: input.answers.length,
            redactions: input.redactions,
            model: output.model,
            resultJson: result,
            inputTokens: output.inputTokens,
            outputTokens: output.outputTokens,
            error: null,
          },
        });
        log.info(
          `analysis ${analysisId}: ${result.themes.length} themes from ${input.answers.length} answers ` +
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
  answers: PreparedAnswer[],
  sent: string[],
): AnalysisResult {
  const themes = output.themes
    .map((theme) => {
      // Answer numbers must exist (1..n); each counted once.
      const numbers = [...new Set(theme.answers)].filter(
        (n) => Number.isInteger(n) && n >= 1 && n <= answers.length,
      );
      // A quote must really be in one of the theme's answers, so nothing
      // invented (or un-redacted) is ever shown as a respondent's words.
      const quotes = [...new Set(theme.quotes.map((q) => oneLine(q).replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')))]
        .filter((quote) => quote.length > 0 && numbers.some((n) => sent[n - 1]!.includes(quote)))
        .slice(0, 3);
      return {
        title: theme.title.trim(),
        description: theme.description.trim(),
        answerCount: numbers.length,
        submissionIds: numbers.map((n) => answers[n - 1]!.submissionId),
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
