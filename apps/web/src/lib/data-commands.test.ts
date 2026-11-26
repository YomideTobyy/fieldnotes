import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ApiClient, ApiReply } from './api';
import { requestThemeAnalysis } from './data-commands';

const projectId = randomUUID();
const formId = randomUUID();

function fakeApi(reply: ApiReply) {
  const sent: { method: string; path: string; body: unknown }[] = [];
  const api = {
    send: async (method: string, path: string, _token: string, body?: unknown) => {
      sent.push({ method, path, body });
      return reply;
    },
  } as unknown as ApiClient;
  return { api, sent };
}

describe('starting a theme analysis (Phase 7)', () => {
  it('of an interview question, or of the whole project', async () => {
    const id = randomUUID();
    const one = fakeApi({ status: 202, body: { id } });
    expect(await requestThemeAnalysis(one.api, 't', projectId, formId, 'arrival')).toEqual({ ok: true, analysisId: id, created: true });
    expect(one.sent).toEqual([{ method: 'POST', path: `/projects/${projectId}/analyses/interview-question`, body: { formId, questionId: 'arrival' } }]);
    const all = fakeApi({ status: 200, body: { id } });
    expect(await requestThemeAnalysis(all.api, 't', projectId, null, null)).toEqual({ ok: true, analysisId: id, created: false });
    expect(all.sent[0]!.path).toBe(`/projects/${projectId}/analyses/project`);
  });

  it('made-up values never reach the API; refusals are passed on', async () => {
    const { api, sent } = fakeApi({ status: 409, body: { message: 'There is nothing to analyse yet.' } });
    expect((await requestThemeAnalysis(api, 't', 'x', null, null)).ok).toBe(false);
    expect((await requestThemeAnalysis(api, 't', projectId, formId, null)).ok).toBe(false);
    expect((await requestThemeAnalysis(api, 't', projectId, 'x', 'arrival')).ok).toBe(false);
    expect((await requestThemeAnalysis(api, 't', projectId, formId, '../q')).ok).toBe(false);
    expect(sent).toEqual([]);
    expect(await requestThemeAnalysis(api, 't', projectId, null, null)).toMatchObject({ ok: false, message: 'There is nothing to analyse yet.' });
  });
});
