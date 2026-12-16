import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import {
  buildPrompt,
  systemPrompt,
  themeOutputSchema,
  ThemeModelError,
  type ThemeModel,
} from './theme-model.js';

// The ThemeModel that asks Claude (Anthropic), when AI_PROVIDER=anthropic.

export interface ClaudeThemeModelOptions {
  /** e.g. "claude-opus-5-5". */
  model: string;
  /** Tests pass a client with a fake `fetch`; otherwise one is created on first use. */
  client?: Anthropic;
}

/** The ThemeModel that asks Claude, through the Anthropic SDK. */
export function claudeThemeModel({ model, client }: ClaudeThemeModelOptions): ThemeModel {
  // Credentials come from the environment (ANTHROPIC_API_KEY in .env).
  // Retries are BullMQ's job (with backoff), so the SDK tries only once.
  const anthropic = client ?? new Anthropic({ maxRetries: 0, timeout: 10 * 60 * 1000 });

  return {
    async analyse(input, signal) {
      let response;
      try {
        response = await anthropic.beta.messages.parse(
          {
            model,
            max_tokens: 16_000,
            // If the model's safety checks decline, the API runs the request
            // again on the model Anthropic recommends for that case.
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            output_config: {
              // Grouping answers is a moderate reasoning task.
              effort: 'medium',
              format: betaZodOutputFormat(themeOutputSchema),
            },
            system: systemPrompt(input.kind),
            messages: [{ role: 'user', content: buildPrompt(input) }],
          },
          { signal },
        );
      } catch (error) {
        throw toThemeModelError(error);
      }

      if (response.stop_reason === 'refusal') {
        const category = response.stop_details?.category;
        throw new ThemeModelError(
          `The AI model declined to analyse these answers${category ? ` (category: ${category})` : ''}.`,
          false,
        );
      }
      if (response.stop_reason === 'max_tokens') {
        throw new ThemeModelError('The AI model ran out of room for its answer.', false);
      }
      const parsed = response.parsed_output;
      if (!parsed) {
        // Answered, so already paid for: asking again would cost the same again.
        throw new ThemeModelError('The AI model returned no usable result. You can start the analysis again.', false);
      }
      return {
        summary: parsed.summary,
        themes: parsed.themes,
        model: response.model,
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
      };
    },
  };
}

/** Sorts SDK errors into "try again later" and "retrying won't help". */
function toThemeModelError(error: unknown): ThemeModelError {
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new ThemeModelError(
      `The AI service refused the credentials (${error.status}). Check ANTHROPIC_API_KEY in .env.`,
      false,
    );
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new ThemeModelError('The AI service is busy (rate limit); will retry.', true);
  }
  if (error instanceof Anthropic.InternalServerError || error instanceof Anthropic.APIConnectionError) {
    return new ThemeModelError(`The AI service could not be reached or failed (${error.message}); will retry.`, true);
  }
  if (error instanceof Anthropic.APIError) {
    // 400 (e.g. too long), 404 (unknown model), ...: the same request would fail again.
    return new ThemeModelError(`The AI service rejected the request (${error.status}): ${error.message}`, false);
  }
  const message = error instanceof Error ? error.message : String(error);
  // E.g. no credentials at all: the SDK fails before sending anything.
  const hint = /authentication/i.test(message) ? ' Set ANTHROPIC_API_KEY in .env.' : '';
  // Not the message itself: an error about a badly written key can repeat the key.
  return new ThemeModelError(`AI analysis could not run (${error instanceof Error ? error.name : 'unknown error'}).${hint}`, false);
}
