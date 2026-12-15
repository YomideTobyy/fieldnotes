import { describe, expect, it } from 'vitest';
import { OfflineError, type ApiClient } from '../api/client';
import { forgotPassword } from './forgot';

function server(email: boolean, answer: 'sent' | 'off' | 'rate_limited' = 'sent') {
  const asked: string[] = [];
  const api = {
    recoveryOptions: async () => ({ email }),
    forgotPassword: async (address: string) => (asked.push(address), answer),
  } as unknown as ApiClient;
  return { asked, apiFor: () => api };
}

describe('forgot password on the phone (Phase 9)', () => {
  it('email on: asks for a link and gives the one answer (no hint whether the account exists)', async () => {
    const { asked, apiFor } = server(true);
    expect(await forgotPassword('192.168.1.20:3000', ' Eno@Example.com ', apiFor)).toEqual({
      kind: 'sent',
      message: expect.stringMatching(/^If an account with this email exists/),
    });
    expect(asked).toEqual(['eno@example.com']);
  });

  it('email off: says to ask the research lead, and asks the server for nothing', async () => {
    const { asked, apiFor } = server(false);
    expect(await forgotPassword('192.168.1.20:3000', 'eno@example.com', apiFor)).toMatchObject({ kind: 'ask_lead', message: /Ask your research lead/ });
    expect(asked).toEqual([]);
  });

  it('explains bad input, limits and being offline', async () => {
    const { apiFor } = server(true, 'rate_limited');
    expect(await forgotPassword('', 'eno@example.com', apiFor)).toMatchObject({ kind: 'problem', title: 'Check the server address' });
    expect(await forgotPassword('192.168.1.20:3000', 'nope', apiFor)).toMatchObject({ kind: 'problem', title: 'Type your email' });
    expect(await forgotPassword('192.168.1.20:3000', 'eno@example.com', apiFor)).toMatchObject({ kind: 'problem', title: 'Too many requests' });
    const offline = () =>
      ({ recoveryOptions: async () => Promise.reject(new OfflineError('x', new Error('no signal'))) }) as unknown as ApiClient;
    expect(await forgotPassword('192.168.1.20:3000', 'eno@example.com', offline)).toMatchObject({ kind: 'problem', title: "Can't reach the server" });
  });
});
