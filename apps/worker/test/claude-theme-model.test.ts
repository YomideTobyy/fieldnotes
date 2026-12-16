import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { claudeThemeModel } from '../src/ai/claude-theme-model.js';
import { SYSTEM_PROMPT, ThemeModelError } from '../src/ai/theme-model.js';

// The real Claude client code, with the network replaced by a fake `fetch`:
// each test sees exactly the HTTP request the SDK would send, and answers it
// the way the API does. No real API call, no API key, no cost.

interface Captured {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

function fakeApi(status: number, responseBody: unknown) {
  const calls: Captured[] = [];
  const client = new Anthropic({
    apiKey: 'test-key-not-real',
    maxRetries: 0,
    fetch: async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(url),
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)),
      });
      return new Response(JSON.stringify(responseBody), {
        status,
        headers: { 'content-type': 'application/json', 'request-id': 'req_test' },
      });
    },
  });
  return { client, calls };
}

function message(output: unknown, overrides: Record<string, unknown> = {}) {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [
      { type: 'thinking', thinking: '', signature: 'sig' },
      { type: 'text', text: JSON.stringify(output) },
    ],
    stop_reason: 'end_turn',
    stop_sequence: null,
    stop_details: null,
    usage: { input_tokens: 1234, output_tokens: 321, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    ...overrides,
  };
}

const input = { questionLabel: 'What problems do you face getting water?', answers: ['The tap is far', 'Water is dirty'] };
const signal = new AbortController().signal;
const output = {
  summary: 'Distance and quality.',
  themes: [{ title: 'Distance', description: 'Far taps.', answers: [1], quotes: ['tap is far'] }],
};

describe('Claude theme model (fake network)', () => {
  it('sends one request: the right model, structured output, fallbacks, and only the given answers', async () => {
    const { client, calls } = fakeApi(200, message(output));
    const result = await claudeThemeModel({ model: 'claude-opus-5-5', client }).analyse(input, signal);

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(call!.headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    expect(call!.headers.get('authorization')).toBe('Bearer test-key-not-real');
    const body = call!.body;
    expect(body).toMatchObject({
      model: 'claude-opus-5-5',
      max_tokens: 16_000,
      fallbacks: 'default',
      system: SYSTEM_PROMPT,
      output_config: { effort: 'medium', format: { type: 'json_schema' } },
    });
    // Current models reject these; they must not be sent.
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('thinking');
    expect(body.messages).toEqual([
      {
        role: 'user',
        content: 'Question: What problems do you face getting water?\n\nAnswers (2):\n[1] The tap is far\n[2] Water is dirty',
      },
    ]);

    expect(result).toEqual({ ...output, model: 'claude-opus-5-5', inputTokens: 1234, outputTokens: 321 });
  });

  it('reports the model that actually answered (e.g. a fallback)', async () => {
    const { client } = fakeApi(200, message(output, { model: 'claude-opus-4-8' }));
    const result = await claudeThemeModel({ model: 'claude-opus-5-5', client }).analyse(input, signal);
    expect(result.model).toBe('claude-opus-4-8');
  });

  it('a refusal is a final failure, with its category', async () => {
    const { client } = fakeApi(
      200,
      message(output, {
        content: [],
        stop_reason: 'refusal',
        stop_details: { type: 'refusal', category: 'general_harms', explanation: null },
      }),
    );
    const failure = claudeThemeModel({ model: 'claude-opus-5-5', client }).analyse(input, signal);
    await expect(failure).rejects.toThrow(ThemeModelError);
    await expect(failure).rejects.toMatchObject({
      retryable: false,
      message: 'The AI model declined to analyse these answers (category: general_harms).',
    });
  });

  it('sorts API errors into "retry later" and "retrying will not help"', async () => {
    const error = (type: string) => ({ type: 'error', error: { type, message: `fake ${type}` } });
    const cases: [number, string, boolean, RegExp][] = [
      [401, 'authentication_error', false, /Check ANTHROPIC_API_KEY/],
      [403, 'permission_error', false, /Check ANTHROPIC_API_KEY/],
      [400, 'invalid_request_error', false, /rejected the request \(400\)/],
      [404, 'not_found_error', false, /rejected the request \(404\)/],
      [429, 'rate_limit_error', true, /busy/],
      [500, 'api_error', true, /will retry/],
      [529, 'overloaded_error', true, /will retry/],
    ];
    for (const [status, type, retryable, text] of cases) {
      const { client } = fakeApi(status, error(type));
      const failure = claudeThemeModel({ model: 'claude-opus-5-5', client }).analyse(input, signal);
      await expect(failure, `${status}`).rejects.toMatchObject({ retryable, message: expect.stringMatching(text) });
    }
  });

  it('a badly written key is never repeated in the error (it is stored and shown)', async () => {
    const failure = claudeThemeModel({ model: 'claude-opus-5-5', client: new Anthropic({ apiKey: 'sk-FAKE\nSECOND-LINE', maxRetries: 0, baseURL: 'http://127.0.0.1:9' }) }).analyse(input, signal);
    const error = await failure.then(() => null, (e: Error) => e);
    expect(error).not.toBeNull();
    expect(error!.message).not.toContain('sk-FAKE');
    expect(error!.message).not.toContain('SECOND-LINE');
  });

  it('without any credentials, says to set ANTHROPIC_API_KEY (and does not retry)', async () => {
    const saved = { key: process.env.ANTHROPIC_API_KEY, token: process.env.ANTHROPIC_AUTH_TOKEN };
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_AUTH_TOKEN;
    try {
      const client = new Anthropic({
        maxRetries: 0,
        fetch: async () => {
          throw new Error('must not be called');
        },
      });
      const failure = claudeThemeModel({ model: 'claude-opus-5-5', client }).analyse(input, signal);
      await expect(failure).rejects.toMatchObject({ retryable: false, message: expect.stringMatching(/Set ANTHROPIC_API_KEY/) });
    } finally {
      if (saved.key !== undefined) process.env.ANTHROPIC_API_KEY = saved.key;
      if (saved.token !== undefined) process.env.ANTHROPIC_AUTH_TOKEN = saved.token;
    }
  });
});
