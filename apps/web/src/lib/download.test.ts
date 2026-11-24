import { randomUUID } from 'node:crypto';
import type { PublicUser } from '@fieldnotes/shared';
import { describe, expect, it } from 'vitest';
import type { ApiClient } from './api';
import { requestAnalysis, requestExport } from './data-commands';
import { proxyExportDownload } from './download';
import type { SessionStore } from './session-store';

const admin = { id: randomUUID(), email: 'a@example.com', name: 'A', isPlatformOwner: false, isActive: true } as PublicUser;
const exportId = randomUUID();
const projectId = randomUUID();

function deps(options: { token?: string | null; user?: PublicUser | null; upstream?: Response }) {
  const asked: string[] = [];
  const api = {
    me: async () => (options.user === undefined ? admin : options.user),
    download: async (path: string, token: string) => {
      asked.push(`${path} as ${token}`);
      return options.upstream ?? new Response('x');
    },
  } as unknown as ApiClient;
  const store = { accessToken: async () => (options.token === undefined ? 'tok' : options.token) } as unknown as SessionStore;
  return { deps: { api, store }, asked };
}

describe('export download through the web server', () => {
  it('streams the file with its name, never cached', async () => {
    const upstream = new Response('﻿"a"\r\n', {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="water-submissions.csv"',
        'content-length': '7',
        'x-internal': 'not passed on',
      },
    });
    const { deps: d, asked } = deps({ upstream });
    const res = await proxyExportDownload(d, 'session', projectId, exportId);

    expect(asked).toEqual([`/projects/${projectId}/exports/${exportId}/download as tok`]);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="water-submissions.csv"');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-internal')).toBeNull();
    // Byte for byte, including the byte order mark Excel needs (.text() would hide it).
    const body = Buffer.from(await res.arrayBuffer());
    expect(body.equals(Buffer.from('﻿"a"\r\n', 'utf8'))).toBe(true);
    expect([...body.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it('without a valid session, or for a deactivated account, goes to the login page (and asks the API nothing)', async () => {
    for (const [sessionId, opts, code] of [
      [undefined, {}, 'expired'],
      ['s', { token: null }, 'expired'],
      ['s', { user: null }, 'expired'],
      ['s', { user: { ...admin, isActive: false } }, 'expired'],
    ] as const) {
      const { deps: d, asked } = deps(opts as Parameters<typeof deps>[0]);
      const res = await proxyExportDownload(d, sessionId, projectId, exportId);
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe(`/login?error=${code}`);
      expect(asked).toEqual([]);
    }
  });

  it("passes on the API's refusal (not ready, expired), and rejects made-up ids", async () => {
    const gone = new Response(JSON.stringify({ message: 'This export has expired. Request a new one.' }), { status: 410 });
    const res = await proxyExportDownload(deps({ upstream: gone }).deps, 's', projectId, exportId);
    expect(res.status).toBe(410);
    expect(await res.text()).toBe('This export has expired. Request a new one.');

    const { deps: d, asked } = deps({});
    expect((await proxyExportDownload(d, 's', projectId, '../../users')).status).toBe(404);
    expect(asked).toEqual([]);
  });
});

describe('export and analysis requests', () => {
  const api = (status: number, body: unknown) => {
    const calls: unknown[] = [];
    return {
      calls,
      client: {
        send: async (...args: unknown[]) => {
          calls.push(args.slice(0, 2).concat(args.slice(3)));
          return { status, body };
        },
      } as unknown as ApiClient,
    };
  };
  const formId = randomUUID();

  it('202 is a new export, 200 the one already in progress', async () => {
    const id = randomUUID();
    expect(await requestExport(api(202, { id }).client, 't', projectId, formId)).toEqual({ ok: true, exportId: id, created: true });
    expect(await requestExport(api(200, { id }).client, 't', projectId, formId)).toEqual({ ok: true, exportId: id, created: false });
  });

  it('sends the question to analyse, and checks the arguments first', async () => {
    const { client, calls } = api(202, { id: randomUUID() });
    await requestAnalysis(client, 't', projectId, formId, 'problems');
    expect(calls).toEqual([['POST', `/projects/${projectId}/forms/${formId}/analyses`, { questionId: 'problems' }]]);

    const untouched = api(202, {});
    expect(await requestAnalysis(untouched.client, 't', projectId, formId, '../x')).toMatchObject({ ok: false });
    expect(await requestExport(untouched.client, 't', projectId, 'nope')).toMatchObject({ ok: false });
    expect(untouched.calls).toEqual([]);
  });

  it("shows the API's reason, e.g. a personal question", async () => {
    const { client } = api(400, { message: 'This question holds personal details (e.g. names or phone numbers), so it is never sent for AI analysis.' });
    expect(await requestAnalysis(client, 't', projectId, formId, 'respondent')).toMatchObject({
      ok: false,
      message: expect.stringMatching(/holds personal details/),
    });
  });
});
