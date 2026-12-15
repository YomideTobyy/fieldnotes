import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ApiClient, ApiReply } from './api';
import { setActive, updateUser } from './user-commands';

function fakeApi(reply: ApiReply) {
  const calls: unknown[][] = [];
  const api = {
    send: async (method: string, path: string, _token: string, body?: unknown) => {
      calls.push(body === undefined ? [method, path] : [method, path, body]);
      return reply;
    },
  } as unknown as ApiClient;
  return { api, calls };
}

const userId = randomUUID();

describe('user commands', () => {
  it("passes on the API's refusals (admin rules)", async () => {
    const self = fakeApi({ status: 403, body: { message: 'You cannot deactivate your own account.' } });
    expect(await setActive(self.api, 't', userId, false)).toMatchObject({ ok: false, message: 'You cannot deactivate your own account.' });
  });

  it('renaming sends only the name (there is no account role any more)', async () => {
    const { api, calls } = fakeApi({ status: 200, body: {} });
    await updateUser(api, 't', userId, { name: ' New name ' });
    expect(calls).toEqual([['PATCH', `/users/${userId}`, { name: 'New name' }]]);
  });

  it('deactivate and reactivate call the right routes', async () => {
    const { api, calls } = fakeApi({ status: 200, body: {} });
    await setActive(api, 't', userId, false);
    await setActive(api, 't', userId, true);
    expect(calls).toEqual([
      ['POST', `/users/${userId}/deactivate`],
      ['POST', `/users/${userId}/reactivate`],
    ]);
  });

  it('rejects made-up arguments before calling the API', async () => {
    const { api, calls } = fakeApi({ status: 200, body: {} });
    expect(await setActive(api, 't', 'not-a-uuid', false)).toMatchObject({ ok: false });
    expect(await setActive(api, 't', userId, 'yes')).toMatchObject({ ok: false });
    expect(await updateUser(api, 't', '../users', { name: 'x' })).toMatchObject({ ok: false });
    expect(calls).toEqual([]);
  });
});
