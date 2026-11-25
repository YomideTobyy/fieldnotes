import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ApiClient, ApiReply } from './api';
import { createForm, publish, saveDraft, startDraft } from './form-commands';

/** A fake API that records calls and answers with the given reply. */
function fakeApi(reply: ApiReply) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const api = {
    send: async (method: string, path: string, _token: string, body?: unknown) => {
      calls.push({ method, path, body });
      return reply;
    },
  } as unknown as ApiClient;
  return { api, calls };
}

const formId = randomUUID();
const projectId = randomUUID();
const base = `/projects/${projectId}`;
const definition = { questions: [{ id: 'q', type: 'short_text', label: 'Q', required: false }] };

describe('form commands', () => {
  it('create: trims, sends, and returns the new id', async () => {
    const { api, calls } = fakeApi({ status: 201, body: { id: formId } });
    expect(await createForm(api, 't', projectId, { title: '  Water  ', description: '' })).toEqual({ ok: true, formId });
    expect(calls).toEqual([{ method: 'POST', path: `${base}/forms`, body: { kind: 'SURVEY', title: 'Water', description: null } }]);
  });

  it('create: an empty title never reaches the API', async () => {
    const { api, calls } = fakeApi({ status: 201, body: {} });
    const result = await createForm(api, 't', projectId, { title: '   ', description: null });
    expect(result).toMatchObject({ ok: false, issues: [{ path: 'title', message: 'Required' }] });
    expect(calls).toEqual([]);
  });

  it('save: sends the definition to the draft', async () => {
    const { api, calls } = fakeApi({ status: 200, body: {} });
    expect(await saveDraft(api, 't', projectId, formId, 2, definition)).toEqual({ ok: true });
    expect(calls).toEqual([{ method: 'PUT', path: `${base}/forms/${formId}/versions/2`, body: { schemaJson: definition } }]);
  });

  it('rejects made-up arguments (server actions can be called with anything)', async () => {
    const { api, calls } = fakeApi({ status: 200, body: {} });
    expect(await saveDraft(api, 't', projectId, '../users', 1, definition)).toMatchObject({ ok: false, message: 'Unknown form or version.' });
    expect(await saveDraft(api, 't', projectId, formId, 1.5, definition)).toMatchObject({ ok: false });
    expect(await saveDraft(api, 't', projectId, formId, 1, { questions: 'all' })).toMatchObject({ ok: false });
    expect(await publish(api, 't', projectId, formId, -1)).toMatchObject({ ok: false });
    expect(await startDraft(api, 't', projectId, 'not-a-uuid')).toMatchObject({ ok: false, message: 'Unknown form.' });
    // ...and a made-up project id.
    expect(await startDraft(api, 't', '../admin', formId)).toMatchObject({ ok: false, message: 'Unknown form.' });
    expect(await createForm(api, 't', 'x', { title: 'T', description: null })).toMatchObject({ ok: false, message: 'Unknown project.' });
    expect(calls).toEqual([]);
  });

  it("passes on the API's message and issues (paths relative to the definition)", async () => {
    const { api } = fakeApi({
      status: 422,
      body: {
        message: 'Version 1 cannot be published.',
        issues: [{ path: 'schemaJson.questions.0.type', message: 'was a number' }, { bogus: true }],
      },
    });
    expect(await publish(api, 't', projectId, formId, 1)).toEqual({
      ok: false,
      message: 'Version 1 cannot be published.',
      issues: [{ path: 'questions.0.type', message: 'was a number' }],
    });

    const conflict = fakeApi({ status: 409, body: { message: 'Version 1 is published and can no longer be changed.' } });
    expect(await saveDraft(conflict.api, 't', projectId, formId, 1, definition)).toMatchObject({
      ok: false,
      message: 'Version 1 is published and can no longer be changed.',
    });
  });

  it('an ended session is reported as such (the page goes to the login)', async () => {
    const { api } = fakeApi({ status: 401, body: { message: 'Unauthorized' } });
    expect(await startDraft(api, 't', projectId, formId)).toEqual({ ok: false, sessionEnded: true });
  });

  it('create: an interview guide keeps its kind; an unknown kind becomes a survey', async () => {
    const { api, calls } = fakeApi({ status: 201, body: { id: formId } });
    await createForm(api, 't', projectId, { title: 'Guide', description: '', kind: 'INTERVIEW_GUIDE' });
    await createForm(api, 't', projectId, { title: 'Other', description: '', kind: 'ADMIN' });
    expect(calls.map((c) => (c.body as { kind: string }).kind)).toEqual(['INTERVIEW_GUIDE', 'SURVEY']);
  });
});
