import OpenAI from 'openai';
import { describe, expect, it } from 'vitest';
import { createThemeModel } from '../src/ai/index.js';
import { openAiThemeModel } from '../src/ai/openai-theme-model.js';
import { SYSTEM_PROMPT, ThemeModelError } from '../src/ai/theme-model.js';

// The real OpenAI client code, with the network replaced by a fake `fetch`:
// each test sees exactly the HTTP request the SDK would send, and answers it
// the way the API does. No real API call, no API key, no cost.

interface Captured {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

function fakeApi(status: number, responseBody: unknown) {
  const calls: Captured[] = [];
  const client = new OpenAI({
    apiKey: 'test-key-not-real',
    maxRetries: 0,
    fetch: async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify(responseBody), {
        status,
        headers: { 'content-type': 'application/json', 'x-request-id': 'req_test' },
      });
    },
  });
  return { client, calls };
}

/** A Responses API reply whose message holds these content parts. */
function reply(content: unknown[], overrides: Record<string, unknown> = {}) {
  return {
    id: 'resp_test',
    object: 'response',
    created_at: 1_790_000_000,
    status: 'completed',
    model: 'gpt-6-luna',
    error: null,
    incomplete_details: null,
    output: [{ type: 'message', id: 'msg_test', role: 'assistant', status: 'completed', content }],
    usage: {
      input_tokens: 1234,
      output_tokens: 321,
      total_tokens: 1555,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens_details: { reasoning_tokens: 100 },
    },
    ...overrides,
  };
}

const output = {
  summary: 'Distance and quality.',
  themes: [{ title: 'Distance', description: 'Far taps.', answers: [1], quotes: ['tap is far'] }],
};
const text = (value: unknown) => ({ type: 'output_text', text: JSON.stringify(value), annotations: [] });
const input = { questionLabel: 'What problems do you face getting water?', answers: ['The tap is far', 'Water is dirty'] };
const signal = new AbortController().signal;

describe('OpenAI theme model (fake network)', () => {
  it('sends one request: the right model, structured output, not stored, only the given answers', async () => {
    const { client, calls } = fakeApi(200, reply([text(output)]));
    const result = await openAiThemeModel({ model: 'gpt-6-luna', client }).analyse(input, signal);

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call!.url).toBe('https://api.openai.com/v1/responses');
    expect(call!.headers.get('authorization')).toBe('Bearer test-key-not-real');
    expect(call!.body).toMatchObject({
      model: 'gpt-6-luna',
      instructions: SYSTEM_PROMPT,
      input: 'Question: What problems do you face getting water?\n\nAnswers (2):\n[1] The tap is far\n[2] Water is dirty',
      reasoning: { effort: 'medium' },
      max_output_tokens: 16_000,
      store: false,
      text: { format: { type: 'json_schema', name: 'themes', strict: true } },
    });

    expect(result).toEqual({ ...output, model: 'gpt-6-luna', inputTokens: 1234, outputTokens: 321 });
  });

  it('a refusal is a final failure', async () => {
    const { client } = fakeApi(200, reply([{ type: 'refusal', refusal: 'I cannot help with that.' }]));
    const failure = openAiThemeModel({ model: 'gpt-6-luna', client }).analyse(input, signal);
    await expect(failure).rejects.toThrow(ThemeModelError);
    await expect(failure).rejects.toMatchObject({
      retryable: false,
      message: 'The AI model declined to analyse these answers: I cannot help with that.',
    });
  });

  it('an unfinished answer (e.g. out of room) is a final failure', async () => {
    const { client } = fakeApi(
      200,
      reply([text(output).text.slice(0, 10)].map((t) => ({ type: 'output_text', text: t, annotations: [] })), {
        status: 'incomplete',
        incomplete_details: { reason: 'max_output_tokens' },
      }),
    );
    await expect(openAiThemeModel({ model: 'gpt-6-luna', client }).analyse(input, signal)).rejects.toMatchObject({
      retryable: false,
      message: 'The AI model stopped before finishing (max_output_tokens).',
    });
  });

  it('sorts API errors into "retry later" and "retrying will not help"', async () => {
    const error = (type: string, code: string | null = null) => ({
      error: { message: `fake ${type}`, type, code, param: null },
    });
    const cases: [number, unknown, boolean, RegExp][] = [
      [401, error('invalid_request_error', 'invalid_api_key'), false, /Check OPENAI_API_KEY/],
      [403, error('permission_error'), false, /Check OPENAI_API_KEY/],
      [400, error('invalid_request_error'), false, /rejected the request \(400\)/],
      [404, error('invalid_request_error', 'model_not_found'), false, /rejected the request \(404\)/],
      // Out of credit is a 429 too, but waiting won't fix it.
      [429, error('insufficient_quota', 'insufficient_quota'), false, /no credit left/],
      [429, error('requests', 'rate_limit_exceeded'), true, /busy/],
      [500, error('server_error'), true, /will retry/],
      [503, error('server_error'), true, /will retry/],
    ];
    for (const [status, body, retryable, message] of cases) {
      const { client } = fakeApi(status, body);
      const failure = openAiThemeModel({ model: 'gpt-6-luna', client }).analyse(input, signal);
      await expect(failure, `${status}`).rejects.toMatchObject({ retryable, message: expect.stringMatching(message) });
    }
  });

  it('a badly written key is never repeated in the error (it is stored and shown)', async () => {
    const failure = openAiThemeModel({ model: 'gpt-6-luna', client: new OpenAI({ apiKey: 'sk-FAKE\nSECOND-LINE', maxRetries: 0, baseURL: 'http://127.0.0.1:9' }) }).analyse(input, signal);
    const error = await failure.then(() => null, (e: Error) => e);
    expect(error).not.toBeNull();
    expect(error!.message).not.toContain('sk-FAKE');
    expect(error!.message).not.toContain('SECOND-LINE');
  });

  it('without OPENAI_API_KEY, the worker still runs; an analysis says to set the key (no retry)', async () => {
    const saved = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      // Creating the model must not throw (the worker starts without a key)...
      const model = openAiThemeModel({ model: 'gpt-6-luna' });
      // ...but using it fails clearly.
      await expect(model.analyse(input, signal)).rejects.toMatchObject({
        retryable: false,
        message: expect.stringMatching(/Set OPENAI_API_KEY in \.env/),
      });
    } finally {
      if (saved !== undefined) process.env.OPENAI_API_KEY = saved;
    }
  });

  it('createThemeModel picks the provider and its default model', () => {
    expect(createThemeModel('openai').model).toBe('gpt-6-luna');
    expect(createThemeModel('anthropic').model).toBe('claude-opus-5-5');
    expect(createThemeModel('openai', 'gpt-6.2-sol').model).toBe('gpt-6.2-sol');
  });
});
