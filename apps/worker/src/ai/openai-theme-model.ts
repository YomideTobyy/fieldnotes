import OpenAI from 'openai';
import { zodTextFormat } from 'openai/helpers/zod';
import {
  buildPrompt,
  systemPrompt,
  themeOutputSchema,
  ThemeModelError,
  type ThemeModel,
} from './theme-model.js';

// The ThemeModel that asks an OpenAI model (the default, AI_PROVIDER=openai),
// through OpenAI's Responses API.

export interface OpenAiThemeModelOptions {
  /** e.g. "gpt-6-luna". */
  model: string;
  /** Tests pass a client with a fake `fetch`. */
  client?: OpenAI;
}

export function openAiThemeModel({ model, client }: OpenAiThemeModelOptions): ThemeModel {
  // Created on first use, not at startup: the SDK refuses to construct a
  // client without OPENAI_API_KEY, and the worker should still run (exports
  // work without AI). Retries are BullMQ's job, so the SDK tries only once.
  let openai = client;

  return {
    async analyse(input, signal) {
      let response;
      try {
        openai ??= new OpenAI({ maxRetries: 0, timeout: 10 * 60 * 1000 });
        response = await openai.responses.parse(
          {
            model,
            instructions: systemPrompt(input.kind),
            input: buildPrompt(input),
            // Grouping answers is a moderate reasoning task.
            reasoning: { effort: 'medium' },
            max_output_tokens: 16_000,
            // The answers are survey data: ask OpenAI not to keep this
            // response for later retrieval (it would by default).
            store: false,
            text: { format: zodTextFormat(themeOutputSchema, 'themes') },
          },
          { signal },
        );
      } catch (error) {
        throw toThemeModelError(error);
      }

      const refusal = response.output
        .flatMap((item) => (item.type === 'message' ? item.content : []))
        .find((part) => part.type === 'refusal');
      if (refusal) {
        throw new ThemeModelError(`The AI model declined to analyse these answers: ${refusal.refusal}`, false);
      }
      if (response.status === 'incomplete') {
        const reason = response.incomplete_details?.reason ?? 'unknown reason';
        throw new ThemeModelError(`The AI model stopped before finishing (${reason}).`, false);
      }
      const parsed = response.output_parsed;
      if (!parsed) {
        // Answered, so already paid for: asking again would cost the same again.
        throw new ThemeModelError('The AI model returned no usable result. You can start the analysis again.', false);
      }
      return {
        summary: parsed.summary,
        themes: parsed.themes,
        model: response.model,
        inputTokens: response.usage?.input_tokens ?? 0,
        outputTokens: response.usage?.output_tokens ?? 0,
      };
    },
  };
}

/** Sorts SDK errors into "try again later" and "retrying won't help". */
function toThemeModelError(error: unknown): ThemeModelError {
  if (error instanceof OpenAI.AuthenticationError || error instanceof OpenAI.PermissionDeniedError) {
    return new ThemeModelError(
      `The AI service refused the credentials (${error.status}). Check OPENAI_API_KEY in .env.`,
      false,
    );
  }
  if (error instanceof OpenAI.RateLimitError) {
    // 429 also means "no credit left": waiting won't fix that.
    if (error.code === 'insufficient_quota') {
      return new ThemeModelError(
        'The OpenAI account has no credit left (insufficient_quota). Add credit at platform.openai.com.',
        false,
      );
    }
    return new ThemeModelError('The AI service is busy (rate limit); will retry.', true);
  }
  if (error instanceof OpenAI.InternalServerError || error instanceof OpenAI.APIConnectionError) {
    return new ThemeModelError(`The AI service could not be reached or failed (${error.message}); will retry.`, true);
  }
  if (error instanceof OpenAI.APIError) {
    // 400 (e.g. too long), 404 (unknown model), ...: the same request would fail again.
    return new ThemeModelError(`The AI service rejected the request (${error.status}): ${error.message}`, false);
  }
  const message = error instanceof Error ? error.message : String(error);
  // E.g. no key at all: the SDK refuses to start.
  const hint = /OPENAI_API_KEY|api key/i.test(message) ? ' Set OPENAI_API_KEY in .env.' : '';
  // Not the message itself: an error about a badly written key can repeat the key.
  return new ThemeModelError(`AI analysis could not run (${error instanceof Error ? error.name : 'unknown error'}).${hint}`, false);
}
