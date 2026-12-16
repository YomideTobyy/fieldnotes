import type { Page } from '@playwright/test';

// A made-up FieldNotes server, inside the browser test: answers the app's
// requests so every screen can be looked at without a real server or data.

export const FAKE_SERVER = 'http://fieldnotes.test';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const WHEN = '2026-12-10T09:00:00.000Z';
const user = { id: id(1), email: 'amina@example.org', name: 'Amina', isPlatformOwner: false, isActive: true, createdAt: WHEN };

const PROJECTS = [
  { id: id(10), name: 'Livelihoods study', role: 'COLLECTOR', participantPrefix: 'AM', lastParticipantNumber: 2 },
  { id: id(11), name: 'Water points in the northern districts', role: 'COLLECTOR', participantPrefix: null, lastParticipantNumber: 0 },
];
const version = (n: number, projectId: string, kind: string, title: string, questions: unknown[]) => ({
  id: id(n), formId: id(n + 100), projectId, kind, title, version: 1, schemaJson: { questions }, publishedAt: WHEN,
});
const open = (key: string, label: string) => ({ id: key, type: 'long_text', label, required: false });
const survey = [
  { id: 'size', type: 'number', label: 'How many people live in this household?', required: true, min: 1, max: 30 },
  { id: 'water', type: 'single_choice', label: 'Where do you get your water?', required: true, choices: [{ id: 'tap', label: 'Tap at home' }, { id: 'well', label: 'Well or borehole' }, { id: 'river', label: 'River or dam' }] },
  { id: 'uses', type: 'multiple_choice', label: 'What do you use it for?', required: false, choices: [{ id: 'drink', label: 'Drinking' }, { id: 'farm', label: 'Farming' }] },
  { id: 'since', type: 'date', label: 'Since when?', required: false },
  { id: 'enough', type: 'yes_no', label: 'Is it enough all year?', required: false },
  { id: 'more', type: 'short_text', label: 'Anything else?', required: false },
];
const VERSIONS = [
  version(20, id(10), 'INTERVIEW_GUIDE', 'Life history guide', [
    open('arrival', 'How did you come to live here?'),
    open('work', 'How do you make a living now, and how has that changed over the years?'),
    open('future', 'What do you hope for?'),
  ]),
  version(21, id(10), 'SURVEY', 'Household survey', survey),
  version(22, id(11), 'SURVEY', 'Water point check', survey),
];
const PARTICIPANTS = [
  { id: id(30), projectId: id(10), code: 'AM-001', consentDate: '2026-12-01', recordingConsent: true, consentNote: 'Signed form', createdAt: WHEN },
  { id: id(31), projectId: id(10), code: 'AM-002', consentDate: '2026-12-02', recordingConsent: false, consentNote: null, createdAt: WHEN },
];

export interface FakeServer {
  /** Which projects the account is in. */
  projects: 'none' | 'one' | 'all';
  /** Refuses what is sent, so the "needs fixing" states can be seen. */
  refuse: boolean;
  /** No connection. */
  offline: boolean;
  /** The audio files it got. */
  recordings: string[];
}

export async function fakeServer(page: Page): Promise<FakeServer> {
  const server: FakeServer = { projects: 'all', refuse: false, offline: false, recordings: [] };
  let preferences: object = { timeZone: null, dateFormat: 'text', theme: 'system', textSize: 'normal', language: 'en' };
  await page.route(`${FAKE_SERVER}/**`, async (route) => {
    if (server.offline) return route.abort('internetdisconnected');
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const answer = (json: unknown, status = 200) => route.fulfill({ status, headers, json });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });

    const projects = server.projects === 'none' ? [] : server.projects === 'one' ? PROJECTS.slice(0, 1) : PROJECTS;
    const batch = (key: string) => {
      const items = (request.postDataJSON() as Record<string, { id: string }[]>)[key]!;
      const results = items.map((item, index) =>
        server.refuse
          ? { index, id: item.id, status: 'rejected', errors: [{ questionId: null, code: 'refused', message: 'The project no longer accepts this.' }] }
          : { index, id: item.id, status: 'created' },
      );
      return answer({ results, summary: { created: server.refuse ? 0 : items.length, duplicate: 0, rejected: server.refuse ? items.length : 0 } });
    };
    switch (`${request.method()} ${path}`) {
      case 'POST /auth/login': {
        const { password } = request.postDataJSON() as { password: string };
        if (password !== 'a-good-password-1') return answer({ message: 'Invalid email or password' }, 401);
        return answer({ accessToken: 'a', tokenType: 'Bearer', expiresIn: 900, refreshToken: 'r', refreshExpiresIn: 999_999, user });
      }
      case 'GET /me':
        return answer(user);
      case 'GET /me/preferences':
      case 'PATCH /me/preferences':
        preferences = { ...preferences, ...(request.postDataJSON() as object | null) };
        return answer(preferences);
      case 'GET /me/email-change':
        return answer({ available: true, pending: null, undoUntil: null, lockFrom: null });
      case 'GET /auth/recovery-options':
        return answer({ email: false });
      case 'GET /sync/forms':
        return answer({ serverTime: new Date().toISOString(), projects, versions: VERSIONS.filter((v) => projects.some((p) => p.id === v.projectId)) });
      case 'GET /sync/participants':
        return answer({ participants: PARTICIPANTS });
      case 'POST /sync/participants':
        return batch('participants');
      case 'POST /sync/submissions':
        return batch('submissions');
      case 'POST /sync/interviews':
        return batch('interviews');
      case 'POST /projects/join':
        server.projects = 'all';
        return answer({ id: id(11), name: PROJECTS[1]!.name, description: null, createdAt: WHEN, role: 'COLLECTOR' });
      default:
        if (request.method() === 'PUT' && path.startsWith('/sync/recordings/')) {
          if (server.refuse) return answer({ message: 'The audio does not match.' }, 422);
          server.recordings.push(path.split('/').at(-1)!);
          return answer({ id: path.split('/').at(-1), uploaded: true });
        }
        return answer({ message: `Not in the made-up server: ${request.method()} ${path}` }, 404);
    }
  });
  return server;
}
