import { expect, test } from '@playwright/test';
import { control, field, shown, signIn, tap } from './helpers';

// Participants in the app's web build: a field worker with a participant
// prefix adds one (consent first), fills in a survey for them, and records an
// interview: ONE recording, the questions as a checklist beside it, with a
// follow-up (Edge's fake microphone). Everything is sent.

const email = process.env.E2E_RECORDER_EMAIL ?? '';
const password = process.env.E2E_RECORDER_PASSWORD ?? '';
const apiUrl = process.env.E2E_API_URL ?? '';
const projectName = process.env.E2E_PROJECT_NAME ?? '';

test('participants: consent first, then a survey and a recorded interview, all sent', async ({ page }) => {
  test.skip(!email || !password || !apiUrl || !projectName, 'Set E2E_RECORDER_EMAIL/PASSWORD, E2E_API_URL and E2E_PROJECT_NAME (pnpm smoke does).');

  await signIn(page, apiUrl, email, password);
  await expect(page.getByRole('heading', { name: 'Hello, Field Recorder' })).toBeVisible();

  // With a prefix, the project's work starts from its participants.
  await tap(page, `Participants in ${projectName}`, 'link');
  // FR-001 was added earlier (by the smoke test, through the API): this new
  // "phone" got it back from the server, so its code isn't given out again.
  await expect(shown(page, 'participant-card')).toHaveText([/FR-001/]);

  // --- A participant: consent first -----------------------------------------
  await tap(page, 'Add participant', 'link');
  await expect(page.getByTestId('new-code')).toHaveText('FR-002');
  await tap(page, 'Save participant');
  await expect(page.getByTestId('participant-problem')).toContainText('Tick the consent box first');
  await tap(page, 'The participant has given informed consent', 'checkbox');
  await tap(page, 'They agreed to be audio-recorded', 'checkbox');
  await field(page, 'How consent was given (optional)').fill('Signed form');
  await tap(page, 'Save participant');
  await expect(page.getByTestId('participant-code')).toHaveText('FR-002');

  // --- A survey for them -----------------------------------------------------
  await tap(page, 'Start survey: Smoke household survey');
  await field(page, 'Household size').fill('6');
  await tap(page, 'Well', 'radio');
  await tap(page, 'Finish survey');
  await expect(page.getByTestId('participant-code')).toHaveText('FR-002');
  await expect(shown(page, 'survey-card')).toHaveCount(1);

  // --- A recorded interview: one recording, the questions as a checklist ------
  await tap(page, 'Start interview: Smoke interview guide');
  const question = (text: string) => page.getByTestId('question-item').filter({ hasText: text });
  const state = page.getByTestId('recording-state');
  await expect(page.getByTestId('question')).toHaveCount(3);
  await expect(control(page, 'Start recording')).toHaveCount(1);
  await expect(state).toHaveText('Not recording');
  await tap(page, 'Start recording');
  await expect(state).toHaveText('Recording');
  // The first question begins with the recording; the others have no time yet.
  await expect(question('How did you come here?').getByTestId('question-time')).toHaveText('0:00');
  await expect(page.getByTestId('question-time')).toHaveCount(1);
  await field(page, 'Notes: How did you come here?').fill('Calm, smiled');
  await page.waitForTimeout(1500);
  // Ticked: done, and the next question is the one being asked.
  await tap(page, 'Done: How did you come here?', 'checkbox');
  await expect(control(page, 'Done: How did you come here?', 'checkbox')).toBeChecked();
  await expect(question('How do you make a living?').getByTestId('question-time')).toHaveText(/^0:0[1-4]$/);
  await field(page, 'Notes: How do you make a living?').fill('Described current work');
  await page.waitForTimeout(1200);
  await tap(page, 'Add a follow-up question to: How do you make a living?');
  await field(page, 'Follow-up question').fill('Who helped you find the work?');
  await tap(page, 'Add');
  await field(page, 'Notes: Who helped you find the work?').fill('Mentioned an uncle');
  await expect(page.getByTestId('follow-up').getByTestId('question-time')).toHaveText(/^0:0[2-9]$/);
  await page.waitForTimeout(1200);

  await tap(page, 'Pause recording');
  await expect(state).toHaveText('Paused');
  const paused = await page.getByTestId('recording-clock').textContent();
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('recording-clock')).toHaveText(paused!);
  await tap(page, 'Resume recording');
  await expect(state).toHaveText('Recording');

  // Not finished, nor left, while it is recording.
  await tap(page, 'Finish interview');
  await expect(page.getByTestId('still-recording')).toContainText('The recording is still running');
  await tap(page, 'Keep recording');
  await tap(page, 'Back');
  await expect(page.getByTestId('still-recording')).toBeVisible();
  // (The question's own button: the bar behind it has one of the same name.)
  await page.getByTestId('still-recording').getByRole('button', { name: 'Stop recording', exact: true }).click();
  await expect(state).toHaveText('Recorded');

  // Listening back, from the follow-up's time.
  await question('Who helped you find the work?').getByTestId('question-time').click();
  await expect(page.getByTestId('player-position')).toContainText(/^0:0[2-9] \/ 0:0/);
  // (It may already have ended: it is only a few seconds long.)
  await control(page, 'Pause listening').click({ timeout: 2000 }).catch(() => undefined);

  // The third guide question is never asked: left out when finishing.
  await tap(page, 'Finish interview');
  await expect(page.getByTestId('confirm-finish')).toBeVisible();
  await tap(page, 'Yes, finish');
  await expect(page.getByTestId('participant-code')).toHaveText('FR-002');
  await expect(shown(page, 'recorded-card')).toHaveCount(1);

  // --- Everything is sent by itself (participant, survey, interview, audio) ----
  // (No page reload: in a browser the recording lives in memory until sent.)
  await tap(page, 'Back');
  await tap(page, 'Sync', 'tab');
  await expect(page.getByTestId('send-status')).toHaveText('All sent', { timeout: 20_000 });
});
